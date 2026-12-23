package com.gymapp.backend.sesion;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.UUID;
import java.util.stream.Stream;
import com.jayway.jsonpath.JsonPath;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;
import com.gymapp.backend.cuenta.*;
import com.gymapp.backend.seguridad.TokenService;

@SpringBootTest
@AutoConfigureMockMvc
@Transactional
class SesionControllerTest {
    @Autowired MockMvc mvc;
    @Autowired UsuarioRepository usuarios;
    @Autowired TokenService tokens;
    @Autowired JdbcTemplate db;
    private final String id = UUID.randomUUID().toString();
    private final String fila = UUID.randomUUID().toString();
    private final String serie = UUID.randomUUID().toString();
    private final String ejercicio = "d0e8f175-b9e6-5e60-92d2-90c779418b43";
    private String ruta() { return "/api/sesiones/" + id; }
    private String cuenta() {
        String uid = UUID.randomUUID().toString();
        return "Bearer " + tokens.emitir(usuarios.saveAndFlush(new Usuario(uid, uid+"@example.org", "Prueba", Nivel.INTERMEDIO)));
    }
    private String datos(int version, int reps) {
        return """
                {"version":%d,"rutinaId":null,"inicio":"2026-12-23T12:00:00.000Z","fin":null,
                "energia":3,"estres":2,"alimentacion":4,"notas":"Prueba",
                "ejercicios":[{"id":"%s","ejercicioId":"%s","notas":null,
                "series":[{"id":"%s","numero":1,"pesoKg":20.50,"repeticiones":%d,
                "rir":2,"completada":true,"notas":null}]}]}
                """.formatted(version, fila, ejercicio, serie, reps);
    }
    private ResultActions guardar(String token, String cuerpo) throws Exception {
        return mvc.perform(put(ruta()).header("Authorization",token).contentType(MediaType.APPLICATION_JSON).content(cuerpo));
    }

    @Test
    void recuperaSerieYReintentaSinDuplicar() throws Exception {
        String t = cuenta();
        guardar(t, datos(0, 10)).andExpect(status().isOk()).andExpect(jsonPath("$.datos.version").value(1));
        guardar(t, datos(0, 10)).andExpect(status().isOk()).andExpect(jsonPath("$.datos.version").value(1));
        guardar(t, datos(1, 12)).andExpect(status().isOk()).andExpect(jsonPath("$.datos.version").value(2));
        guardar(t, datos(1, 12)).andExpect(status().isOk()).andExpect(jsonPath("$.datos.version").value(2));
        mvc.perform(get(ruta()).header("Authorization",t)).andExpect(status().isOk())
                .andExpect(jsonPath("$.datos.ejercicios[0].series[0].repeticiones").value(12))
                .andExpect(jsonPath("$.datos.ejercicios[0].series[0].pesoKg").value(20.5));
        assertThat(db.queryForObject("SELECT COUNT(*) FROM serie WHERE id=?",Integer.class,serie)).isEqualTo(1);
        guardar(t, datos(1, 8)).andExpect(status().isConflict());
    }

    @Test
    void aislaCuentasYBloqueaSesionEliminada() throws Exception {
        String a = cuenta(), b = cuenta();
        guardar(a, datos(0,10)).andExpect(status().isOk());
        mvc.perform(get(ruta())).andExpect(status().isUnauthorized());
        mvc.perform(get(ruta()).header("Authorization",b)).andExpect(status().isNotFound());
        mvc.perform(get("/api/sesiones").header("Authorization",b)).andExpect(jsonPath("$").isEmpty());
        guardar(b, datos(0,10)).andExpect(status().isConflict());
        mvc.perform(delete(ruta()+"?version=1").header("Authorization",b)).andExpect(status().isNotFound());
        for(int i=0;i<2;i++) mvc.perform(delete(ruta()+"?version=1").header("Authorization",a))
                .andExpect(status().isOk()).andExpect(jsonPath("$.datos.version").value(2));
        guardar(a,datos(1,10)).andExpect(status().isConflict());
        mvc.perform(get("/api/sesiones").header("Authorization",a))
                .andExpect(jsonPath("$[0].eliminada").value(true))
                .andExpect(jsonPath("$[0].datos.ejercicios").isEmpty());
    }

    @Test
    void paginaPorInicioYUuidConSeriesYBorradosDeLaCuenta() throws Exception {
        String t = cuenta(), otra = cuenta();
        String primero = UUID.randomUUID().toString();
        var empatados = Stream.of(id, UUID.randomUUID().toString()).sorted().toList();
        String inicio = "2026-12-23T12:00:00.000Z";
        String vacia = "{\"version\":0,\"inicio\":\"%s\",\"ejercicios\":[]}";
        guardar(t, datos(0, 10)).andExpect(status().isOk());
        String borrada = empatados.stream().filter(clave -> !clave.equals(id)).findFirst().orElseThrow();
        guardarEn(t, borrada, vacia.formatted(inicio));
        mvc.perform(delete("/api/sesiones/{id}", borrada).param("version", "1")
                .header("Authorization", t)).andExpect(status().isOk());
        guardarEn(t, primero, vacia.formatted("2026-12-23T12:00:00.001Z"));
        guardarEn(otra, UUID.randomUUID().toString(), vacia.formatted(inicio));

        String cursor = null;
        for (String clave : List.of(primero, empatados.getFirst(), empatados.getLast())) {
            var peticion = get("/api/sesiones").param("limite", "1").header("Authorization", t);
            if (cursor != null) peticion.param("cursor", cursor);
            var resultado = mvc.perform(peticion).andExpect(status().isOk())
                    .andExpect(jsonPath("$.sesiones.length()").value(1))
                    .andExpect(jsonPath("$.sesiones[0].id").value(clave));
            if (clave.equals(id)) resultado.andExpect(jsonPath("$.sesiones[0].datos.ejercicios[0].series[0].id").value(serie));
            if (clave.equals(borrada)) resultado.andExpect(jsonPath("$.sesiones[0].eliminada").value(true));
            cursor = JsonPath.read(resultado.andReturn().getResponse().getContentAsString(), "$.siguienteCursor");
            if (!clave.equals(empatados.getLast())) assertThat(cursor).isNotNull();
            if (clave.equals(primero)) {
                mvc.perform(get("/api/sesiones").param("cursor", cursor).header("Authorization", t))
                        .andExpect(status().isOk()).andExpect(jsonPath("$.sesiones.length()").value(2))
                        .andExpect(jsonPath("$.sesiones[0].id").value(empatados.getFirst()))
                        .andExpect(jsonPath("$.sesiones[1].id").value(empatados.getLast()));
            }
        }
        assertThat(cursor).isNull();
        mvc.perform(get("/api/sesiones").header("Authorization", t))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(3))
                .andExpect(jsonPath("$[0].id").value(primero))
                .andExpect(jsonPath("$[1].id").value(empatados.getFirst()))
                .andExpect(jsonPath("$[2].id").value(empatados.getLast()));
    }

    @Test
    void validaPaginacionYDevuelvePaginaVacia() throws Exception {
        String t = cuenta();
        for (String limite : List.of("0", "101", "abc")) {
            mvc.perform(get("/api/sesiones").param("limite", limite).header("Authorization", t))
                    .andExpect(status().isBadRequest());
        }
        mvc.perform(get("/api/sesiones").param("cursor", "incorrecto").header("Authorization", t))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.mensaje").exists());
        mvc.perform(get("/api/sesiones").param("limite", "100").header("Authorization", t))
                .andExpect(status().isOk()).andExpect(jsonPath("$.sesiones").isEmpty())
                .andExpect(jsonPath("$.siguienteCursor").value(org.hamcrest.Matchers.nullValue()));
        mvc.perform(get("/api/sesiones").param("limite", "1")).andExpect(status().isUnauthorized());
    }

    private void guardarEn(String token, String clave, String cuerpo) throws Exception {
        mvc.perform(put("/api/sesiones/{id}", clave).header("Authorization", token)
                .contentType(MediaType.APPLICATION_JSON).content(cuerpo)).andExpect(status().isOk());
    }

    @Test
    void validaSinGuardarParcialmente() throws Exception {
        String t=cuenta();
        guardar(t,datos(0,10).replace("\"rir\":2","\"rir\":11")).andExpect(status().isBadRequest());
        guardar(t,datos(0,10).replace("\"numero\":1","\"numero\":2")).andExpect(status().isBadRequest());
        guardar(t,datos(0,10).replace("\"fin\":null","\"fin\":\"2026-12-22T12:00:00Z\"")).andExpect(status().isBadRequest());
        guardar(t,datos(0,10).replace(ejercicio,UUID.randomUUID().toString())).andExpect(status().isBadRequest());
        mvc.perform(get(ruta()).header("Authorization",t)).andExpect(status().isNotFound());
    }

    @Test
    @Transactional(propagation=org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    void conflictoDeFilaRevierteCabeceraNueva() throws Exception {
        String t=cuenta();
        String uid=UUID.fromString(com.jayway.jsonpath.JsonPath.read(
                mvc.perform(get("/api/cuenta").header("Authorization",t)).andReturn().getResponse().getContentAsString(),
                "$.id")).toString();
        try {
            guardar(t,datos(0,10)).andExpect(status().isOk());
            String otro=UUID.randomUUID().toString();
            mvc.perform(put("/api/sesiones/"+otro).header("Authorization",t).contentType(MediaType.APPLICATION_JSON)
                    .content(datos(0,10))).andExpect(status().isConflict());
            assertThat(db.queryForObject("SELECT COUNT(*) FROM sesion WHERE id=?",Integer.class,otro)).isZero();
        } finally {
            db.update("DELETE sr FROM serie sr JOIN sesion_ejercicio e ON e.id=sr.sesion_ejercicio_id JOIN sesion s ON s.id=e.sesion_id WHERE s.usuario_id=?",uid);
            db.update("DELETE e FROM sesion_ejercicio e JOIN sesion s ON s.id=e.sesion_id WHERE s.usuario_id=?",uid);
            db.update("DELETE FROM sesion WHERE usuario_id=?",uid);
            usuarios.deleteById(uid);
        }
    }

    @Test
    void retiraYRecuperaFilasManteniendoSusIdentificadores() throws Exception {
        String t=cuenta();
        guardar(t,datos(0,10)).andExpect(status().isOk());
        String vacia="""
                {"version":1,"inicio":"2026-12-23T12:00:00Z","energia":3,"estres":2,
                "alimentacion":4,"notas":"Prueba","ejercicios":[]}
                """;
        guardar(t,vacia).andExpect(status().isOk()).andExpect(jsonPath("$.datos.ejercicios").isEmpty());
        assertThat(db.queryForObject("SELECT deleted_at IS NOT NULL FROM serie WHERE id=?",Boolean.class,serie)).isTrue();
        guardar(t,datos(2,10)).andExpect(status().isOk())
                .andExpect(jsonPath("$.datos.ejercicios[0].id").value(fila))
                .andExpect(jsonPath("$.datos.ejercicios[0].series[0].id").value(serie));
    }

    @Test
    void conservaSesionDeRutinaBorradaYFinaliza() throws Exception {
        String t=cuenta(), rutina=UUID.randomUUID().toString();
        String uid=db.queryForObject("SELECT id FROM usuario WHERE email LIKE '%@example.org' ORDER BY created_at DESC LIMIT 1",String.class);
        db.update("INSERT INTO rutina(id,usuario_id,nombre,deleted_at) VALUES(?,?,?,CURRENT_TIMESTAMP(3))",rutina,uid,"Anterior");
        String cuerpo=datos(0,10).replace("\"rutinaId\":null","\"rutinaId\":\""+rutina+"\"")
                .replace("\"fin\":null","\"fin\":\"2026-12-23T13:00:00Z\"");
        guardar(t,cuerpo).andExpect(status().isOk()).andExpect(jsonPath("$.datos.rutinaId").value(rutina));
        mvc.perform(get(ruta()).header("Authorization",t)).andExpect(jsonPath("$.datos.fin").value("2026-12-23T13:00:00Z"));
    }
}
