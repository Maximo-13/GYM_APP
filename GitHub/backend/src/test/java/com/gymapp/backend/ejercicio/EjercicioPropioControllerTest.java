package com.gymapp.backend.ejercicio;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.util.UUID;

import com.gymapp.backend.cuenta.Nivel;
import com.gymapp.backend.cuenta.Usuario;
import com.gymapp.backend.cuenta.UsuarioRepository;
import com.gymapp.backend.seguridad.TokenService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@AutoConfigureMockMvc
@Transactional
class EjercicioPropioControllerTest {
    private static final String RUTA = "/api/ejercicios/propios";
    private static final String CATALOGO = "d0e8f175-b9e6-5e60-92d2-90c779418b43";
    private final String id = UUID.randomUUID().toString();
    @Autowired MockMvc mvc;
    @Autowired UsuarioRepository usuarios;
    @Autowired TokenService tokens;
    @Autowired JdbcTemplate db;

    @Test
    void creaSinClasificacionYControlaVersionesYReintentos() throws Exception {
        String token = cuenta();
        guardar(token, id, ficha(0, "  Remo local  ")).andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(id)).andExpect(jsonPath("$.version").value(1))
                .andExpect(jsonPath("$.ficha.nombre").value("Remo local"))
                .andExpect(jsonPath("$.ficha.musculoId").value(nullValue()))
                .andExpect(jsonPath("$.ficha.patronArticularId").value(nullValue()));
        guardar(token, id, ficha(0, "Remo local")).andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(1));
        guardar(token, id, ficha(1, "Remo editado")).andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(2));
        guardar(token, id, ficha(1, "Remo editado")).andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(2));
        guardar(token, id, ficha(1, "Edición antigua")).andExpect(status().isConflict());
        guardar(token, id, ficha(3, "Remo editado")).andExpect(status().isConflict());
        mvc.perform(get(RUTA).header("Authorization", token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1)).andExpect(jsonPath("$[0].id").value(id));
    }

    @Test
    void aislaCuentasYProtegeElCatalogo() throws Exception {
        String a = cuenta(), b = cuenta();
        guardar(a, id, ficha(0, "De A")).andExpect(status().isOk());
        mvc.perform(get(RUTA)).andExpect(status().isUnauthorized());
        mvc.perform(get(RUTA).header("Authorization", b)).andExpect(jsonPath("$").isEmpty());
        for (String ajeno : new String[]{id, CATALOGO}) {
            mvc.perform(get(RUTA + "/{id}", ajeno).header("Authorization", b)).andExpect(status().isNotFound());
            eliminar(b, ajeno, "1").andExpect(status().isNotFound());
            guardar(b, ajeno, ficha(0, "Intento")).andExpect(status().isConflict());
        }
        String propietario = db.queryForObject("SELECT usuario_id FROM ejercicio WHERE id=?", String.class, id);
        db.update("UPDATE usuario SET deleted_at=CURRENT_TIMESTAMP(3) WHERE id=?", propietario);
        mvc.perform(get(RUTA).header("Authorization", a)).andExpect(status().isUnauthorized());
    }

    @Test
    void validaFichaYMantieneElMusculoPrincipal() throws Exception {
        String token = cuenta();
        guardar(token, id, ficha(0, "  ")).andExpect(status().isBadRequest());
        for (String campo : new String[]{"musculoId", "patronArticularId"}) {
            guardar(token, id, fichaCon(0, campo, UUID.randomUUID().toString())).andExpect(status().isBadRequest());
        }
        guardar(token, id, fichaCon(0, "enfasis", "otro")).andExpect(status().isBadRequest());
        mvc.perform(get(RUTA + "/{id}", id).header("Authorization", token)).andExpect(status().isNotFound());

        String musculo = db.queryForObject("SELECT id FROM musculo ORDER BY id LIMIT 1", String.class);
        String patron = db.queryForObject("SELECT id FROM patron_articular ORDER BY id LIMIT 1", String.class);
        String clasificada = """
                {"version":0,"ficha":{"nombre":"Propio","musculoId":"%s","patronArticularId":"%s",
                "enfasis":"NEUTRO","equipo":"Polea","notas":"Prueba"}}
                """.formatted(musculo, patron);
        guardar(token, id, clasificada).andExpect(status().isOk())
                .andExpect(jsonPath("$.ficha.musculoId").value(musculo))
                .andExpect(jsonPath("$.ficha.patronArticularId").value(patron));
        assertThat(db.queryForObject("SELECT factor FROM ejercicio_musculo WHERE ejercicio_id=? AND musculo_id=?",
                java.math.BigDecimal.class, id, musculo)).isEqualByComparingTo("1.00");
        guardar(token, id, ficha(1, "Propio")).andExpect(status().isOk())
                .andExpect(jsonPath("$.ficha.musculoId").value(nullValue()));
        assertThat(db.queryForObject("SELECT COUNT(*) FROM ejercicio_musculo WHERE ejercicio_id=?", Integer.class, id)).isZero();
    }

    @Test
    void conservaReferenciasYAdmiteCargasPendientesTrasElBorrado() throws Exception {
        String a = cuenta(), b = cuenta();
        guardar(a, id, ficha(0, "Propio")).andExpect(status().isOk());
        String rutina = "/api/rutinas/" + UUID.randomUUID();
        String sesion = "/api/sesiones/" + UUID.randomUUID();
        String plantilla = """
                {"version":%d,"nombre":"Plantilla","orden":0,"ejercicios":[{"id":"%s","ejercicioId":"%s"}]}
                """;
        String fila = UUID.randomUUID().toString();
        String entrenamiento = """
                {"version":0,"inicio":"2026-12-23T12:00:00Z","ejercicios":[{"id":"%s","ejercicioId":"%s","series":[]}]}
                """.formatted(UUID.randomUUID(), id);
        putJson(rutina, b, plantilla.formatted(0, fila, id)).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.mensaje").value("Ejercicio no disponible"));
        putJson(sesion, b, entrenamiento).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.mensaje").value("Ejercicio repetido o no disponible"));
        putJson(rutina, a, plantilla.formatted(0, fila, id)).andExpect(status().isOk());
        putJson(sesion, a, entrenamiento).andExpect(status().isOk());
        eliminar(a, id, "2").andExpect(status().isConflict());
        for (int i = 0; i < 2; i++) eliminar(a, id, "1").andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(2)).andExpect(jsonPath("$.eliminado").value(true));
        guardar(a, id, ficha(2, "Propio")).andExpect(status().isConflict());
        mvc.perform(get(RUTA + "/{id}", id).header("Authorization", a)).andExpect(status().isOk())
                .andExpect(jsonPath("$.ficha.nombre").value("Propio"));
        mvc.perform(get(RUTA).header("Authorization", a)).andExpect(jsonPath("$[0].eliminado").value(true));
        putJson(rutina, a, plantilla.formatted(1, fila, id).replace("Plantilla", "Editada"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.ejercicios[0].ejercicioId").value(id));
        putJson(sesion, a, entrenamiento.replace("\"version\":0", "\"version\":1,\"notas\":\"Registro sin conexión\""))
                .andExpect(status().isOk()).andExpect(jsonPath("$.datos.ejercicios[0].ejercicioId").value(id));
    }

    private String cuenta() {
        String uid = UUID.randomUUID().toString();
        return "Bearer " + tokens.emitir(usuarios.saveAndFlush(new Usuario(uid, uid + "@example.org", "Prueba", Nivel.INTERMEDIO)));
    }

    private static String ficha(int version, String nombre) {
        return "{\"version\":%d,\"ficha\":{\"nombre\":\"%s\"}}".formatted(version, nombre);
    }

    private static String fichaCon(int version, String campo, String valor) {
        return "{\"version\":%d,\"ficha\":{\"nombre\":\"Propio\",\"%s\":\"%s\"}}".formatted(version, campo, valor);
    }

    private ResultActions guardar(String token, String clave, String cuerpo) throws Exception {
        return putJson(RUTA + "/" + clave, token, cuerpo);
    }

    private ResultActions putJson(String ruta, String token, String cuerpo) throws Exception {
        return mvc.perform(put(ruta).header("Authorization", token).contentType(MediaType.APPLICATION_JSON).content(cuerpo));
    }

    private ResultActions eliminar(String token, String clave, String version) throws Exception {
        return mvc.perform(delete(RUTA + "/{id}", clave).param("version", version).header("Authorization", token));
    }
}
