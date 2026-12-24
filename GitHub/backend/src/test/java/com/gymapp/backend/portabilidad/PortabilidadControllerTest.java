package com.gymapp.backend.portabilidad;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.util.Comparator;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import com.gymapp.backend.cuenta.Nivel;
import com.gymapp.backend.cuenta.Usuario;
import com.gymapp.backend.cuenta.UsuarioRepository;
import com.gymapp.backend.portabilidad.PortabilidadController.Paquete;
import com.gymapp.backend.portabilidad.PortabilidadController.Resultado;
import com.gymapp.backend.seguridad.TokenService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest
@AutoConfigureMockMvc
@Transactional
class PortabilidadControllerTest {
    private static final String EXPORTAR = "/api/entrenamientos/exportacion";
    private static final String IMPORTAR = "/api/entrenamientos/importaciones/";
    private static final String CATALOGO = "d0e8f175-b9e6-5e60-92d2-90c779418b43";
    private static final String VACIO = """
            {"formato":1,"ejerciciosPropios":[],"columnas":[],"rutinas":[],"sesiones":[]}
            """;

    @Autowired MockMvc mvc;
    @Autowired UsuarioRepository usuarios;
    @Autowired TokenService tokens;
    @Autowired JdbcTemplate db;
    @Autowired JsonMapper json;

    @Test
    void idaYVueltaConservaDatosRelacionesValoresYVolumen() throws Exception {
        Cuenta origen = cuenta(), destino = cuenta();
        String ejercicio = id(), columna = id(), texto = id(), rutina = id(), activa = id(), sesion = id(), libre = id();
        var musculos = db.queryForList("SELECT id FROM musculo ORDER BY id LIMIT 2", String.class);
        putJson("/api/ejercicios/propios/" + ejercicio, origen, """
                {"version":0,"ficha":{"nombre":"Remo propio","musculoId":"%s","notas":"banda y técnica"}}
                """.formatted(musculos.getFirst())).andExpect(status().isOk());
        db.update("INSERT INTO ejercicio_musculo(ejercicio_id,musculo_id,factor) VALUES(?,?,0.50)", ejercicio, musculos.getLast());
        putJson("/api/columnas/" + columna, origen, """
                {"version":0,"ficha":{"nombre":"Descanso","tipo":"NUMERO","unidad":"s","orden":0}}
                """).andExpect(status().isOk());
        putJson("/api/columnas/" + texto, origen, """
                {"version":0,"ficha":{"nombre":"Tempo","tipo":"TEXTO","orden":1}}
                """).andExpect(status().isOk());
        for (String r : new String[]{rutina, activa}) {
            putJson("/api/rutinas/" + r, origen, """
                    {"version":0,"nombre":"Espalda","diaSemana":2,"orden":1,"ejercicios":[
                     {"id":"%s","ejercicioId":"%s","seriesObjetivo":3,"notas":"Primero"},
                     {"id":"%s","ejercicioId":"%s","seriesObjetivo":2}]}
                    """.formatted(id(), ejercicio, id(), CATALOGO)).andExpect(status().isOk());
        }
        putJson("/api/sesiones/" + sesion, origen, """
                {"version":0,"rutinaId":"%s","inicio":"2026-12-23T12:00:00.123Z","fin":"2026-12-23T13:00:00.456Z",
                 "energia":3,"estres":2,"alimentacion":4,"notas":"Sesión completa","ejercicios":[
                  {"id":"%s","ejercicioId":"%s","notas":"Ejercicio propio","series":[
                    {"id":"%s","numero":1,"pesoKg":12.25,"repeticiones":8,"rir":2,"completada":true,"notas":"Serie",
                     "valoresColumnas":[{"columnaId":"%s","valorNumero":90.5},{"columnaId":"%s","valorTexto":"3-1-1"}]},
                    {"id":"%s","numero":2,"completada":false,"valoresColumnas":[]}]},
                  {"id":"%s","ejercicioId":"%s","series":[]}]}
                """.formatted(rutina, id(), ejercicio, id(), columna, texto, id(), id(), CATALOGO)).andExpect(status().isOk());
        String sinFilas = "{\"version\":0,\"inicio\":\"2026-12-24T12:00:00Z\",\"ejercicios\":[]}";
        putJson("/api/sesiones/" + libre, origen, sinFilas).andExpect(status().isOk());
        String borrada = id();
        putJson("/api/sesiones/" + borrada, origen, sinFilas).andExpect(status().isOk());
        borrar("/api/sesiones/" + borrada, origen);
        borrar("/api/rutinas/" + rutina, origen);
        borrar("/api/columnas/" + texto, origen);
        borrar("/api/ejercicios/propios/" + ejercicio, origen);

        String archivo = exportar(origen);
        Paquete primero = json.readValue(archivo, Paquete.class);
        String importacion = IMPORTAR + id();
        putJson(importacion, destino, archivo).andExpect(status().isOk())
                .andExpect(jsonPath("$.repetida").value(false)).andExpect(jsonPath("$.sesiones").value(2))
                .andExpect(jsonPath("$.series").value(2)).andExpect(jsonPath("$.valoresColumna").value(2));
        putJson(importacion, destino, archivo).andExpect(status().isOk()).andExpect(jsonPath("$.repetida").value(true));
        putJson(importacion, destino, VACIO).andExpect(status().isConflict());
        Paquete segundo = json.readValue(exportar(destino), Paquete.class);
        assertThat(segundo.ejerciciosPropios()).usingRecursiveComparison().ignoringFields("id")
                .isEqualTo(primero.ejerciciosPropios());
        assertThat(segundo.columnas()).usingRecursiveComparison().ignoringFields("id").isEqualTo(primero.columnas());
        var porEstado = Comparator.comparing(PortabilidadController.Rutina::eliminada);
        assertThat(segundo.rutinas().stream().sorted(porEstado).toList()).usingRecursiveComparison()
                .ignoringFieldsMatchingRegexes(".*\\bid$", ".*ejercicioId$")
                .isEqualTo(primero.rutinas().stream().sorted(porEstado).toList());
        assertThat(segundo.sesiones()).usingRecursiveComparison().ignoringCollectionOrderInFieldsMatchingRegexes(".*valoresColumnas")
                .ignoringFieldsMatchingRegexes(".*\\bid$", ".*ejercicioId$", ".*columnaId$", ".*rutinaId$")
                .isEqualTo(primero.sesiones());

        var propio = segundo.ejerciciosPropios().getFirst();
        var historica = segundo.sesiones().getLast();
        var archivada = segundo.rutinas().stream().filter(PortabilidadController.Rutina::eliminada).findFirst().orElseThrow();
        var vigente = segundo.rutinas().stream().filter(r -> !r.eliminada()).findFirst().orElseThrow();
        assertThat(historica.id().toString()).isNotEqualTo(sesion);
        assertThat(segundo.sesiones().getFirst().datos().rutinaId()).isNull();
        assertThat(historica.datos().rutinaId()).isEqualTo(archivada.id());
        assertThat(historica.datos().ejercicios().getFirst().ejercicioId()).isEqualTo(propio.id());
        assertThat(vigente.ejercicios().getFirst().ejercicioId()).isEqualTo(propio.id());
        assertThat(vigente.ejercicios().getLast().ejercicioId().toString()).isEqualTo(CATALOGO);
        var serie = historica.datos().ejercicios().getFirst().series().getFirst();
        assertThat(serie.valoresColumnas()).anySatisfy(v -> {
            assertThat(v.columnaId()).isEqualTo(segundo.columnas().getFirst().id());
            assertThat(v.valorNumero()).isEqualByComparingTo("90.5");
        }).anySatisfy(v -> {
            assertThat(v.columnaId()).isEqualTo(segundo.columnas().getLast().id());
            assertThat(v.valorTexto()).isEqualTo("3-1-1");
        });
        assertThat(volumen(destino)).isEqualTo(volumen(origen));
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void dosPeticionesConcurrentesConfirmanUnaSolaImportacion() throws Exception {
        Cuenta cuenta = cuenta();
        String importacion = IMPORTAR + id();
        String paquete = """
                {"formato":1,"ejerciciosPropios":[],"columnas":[],"rutinas":[],"sesiones":[
                  {"id":"%s","datos":{"version":0,"inicio":"2026-12-23T12:00:00Z","ejercicios":[]}}]}
                """.formatted(id());
        try (var hilos = Executors.newFixedThreadPool(2)) {
            var salida = new CyclicBarrier(2);
            java.util.concurrent.Callable<Resultado> importar = () -> {
                salida.await(10, TimeUnit.SECONDS);
                String respuesta = putJson(importacion, cuenta, paquete).andExpect(status().isOk())
                        .andExpect(jsonPath("$.sesiones").value(1)).andReturn().getResponse().getContentAsString();
                return json.readValue(respuesta, Resultado.class);
            };
            var primera = hilos.submit(importar);
            var segunda = hilos.submit(importar);
            assertThat(java.util.List.of(primera.get(20, TimeUnit.SECONDS).repetida(),
                    segunda.get(20, TimeUnit.SECONDS).repetida())).containsExactlyInAnyOrder(false, true);
            assertThat(db.queryForObject("SELECT COUNT(*) FROM sesion WHERE usuario_id=?", Integer.class, cuenta.id())).isOne();
            assertThat(db.queryForObject("SELECT COUNT(*) FROM importacion_entrenamiento WHERE usuario_id=?",
                    Integer.class, cuenta.id())).isOne();
        } finally {
            db.update("DELETE FROM importacion_entrenamiento WHERE usuario_id=?", cuenta.id());
            db.update("DELETE FROM sesion WHERE usuario_id=?", cuenta.id());
            usuarios.deleteById(cuenta.id());
        }
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void unaReferenciaInvalidaRevierteLaImportacionCompleta() throws Exception {
        Cuenta cuenta = cuenta();
        String importacion = IMPORTAR + id();
        try {
            String invalido = """
                    {"formato":1,"ejerciciosPropios":[{"id":"%s","eliminado":false,
                      "ficha":{"nombre":"Debe revertirse"},"factores":[]}],"columnas":[],"rutinas":[],"sesiones":[
                      {"id":"%s","datos":{"version":0,"inicio":"2026-12-23T12:00:00Z","rutinaId":"%s","ejercicios":[]}}]}
                    """.formatted(id(), id(), id());
            putJson(importacion, cuenta, invalido).andExpect(status().isBadRequest());
            assertThat(db.queryForObject("SELECT COUNT(*) FROM ejercicio WHERE usuario_id=?", Integer.class, cuenta.id())).isZero();
            assertThat(db.queryForObject("SELECT COUNT(*) FROM importacion_entrenamiento WHERE usuario_id=?",
                    Integer.class, cuenta.id())).isZero();
            putJson(importacion, cuenta, VACIO).andExpect(status().isOk()).andExpect(jsonPath("$.repetida").value(false));
        } finally {
            db.update("DELETE FROM importacion_entrenamiento WHERE usuario_id=?", cuenta.id());
            db.update("DELETE FROM ejercicio WHERE usuario_id=?", cuenta.id());
            usuarios.deleteById(cuenta.id());
        }
    }

    @Test
    void protegeLasRutasYRechazaFormatosYReferenciasAjenas() throws Exception {
        Cuenta a = cuenta(), b = cuenta();
        mvc.perform(get(EXPORTAR)).andExpect(status().isUnauthorized());
        mvc.perform(put(IMPORTAR + id()).contentType(MediaType.APPLICATION_JSON).content(VACIO)).andExpect(status().isUnauthorized());
        putJson(IMPORTAR + id(), a, VACIO.replace("\"formato\":1", "\"formato\":2")).andExpect(status().isBadRequest());
        String ajeno = id();
        putJson("/api/ejercicios/propios/" + ajeno, b, "{\"version\":0,\"ficha\":{\"nombre\":\"Ajeno\"}}")
                .andExpect(status().isOk());
        assertThat(json.readValue(exportar(a), Paquete.class).ejerciciosPropios()).isEmpty();
        putJson(IMPORTAR + id(), a, """
                {"formato":1,"ejerciciosPropios":[],"columnas":[],"rutinas":[],"sesiones":[
                 {"id":"%s","datos":{"version":0,"inicio":"2026-12-23T12:00:00Z","ejercicios":[
                   {"id":"%s","ejercicioId":"%s","series":[]}]}}]}
                """.formatted(id(), id(), ajeno)).andExpect(status().isBadRequest());
    }

    private record Cuenta(String id, String token) {}

    private Cuenta cuenta() {
        String id = id();
        var usuario = usuarios.saveAndFlush(new Usuario(id, id + "@example.org", "Prueba", Nivel.PRINCIPIANTE));
        return new Cuenta(id, "Bearer " + tokens.emitir(usuario));
    }

    private String exportar(Cuenta cuenta) throws Exception {
        return mvc.perform(get(EXPORTAR).header("Authorization", cuenta.token())).andExpect(status().isOk())
                .andExpect(header().string("Content-Disposition", "attachment; filename=\"gymapp-entrenamientos.json\""))
                .andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
    }

    private String volumen(Cuenta cuenta) throws Exception {
        return mvc.perform(get("/api/progreso/volumen").param("desde", "2026-12-23T00:00:00Z")
                .param("hasta", "2026-12-25T00:00:00Z").header("Authorization", cuenta.token())).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
    }

    private ResultActions putJson(String ruta, Cuenta cuenta, String datos) throws Exception {
        return mvc.perform(put(ruta).header("Authorization", cuenta.token()).contentType(MediaType.APPLICATION_JSON).content(datos));
    }

    private void borrar(String ruta, Cuenta cuenta) throws Exception {
        mvc.perform(delete(ruta).param("version", "1").header("Authorization", cuenta.token())).andExpect(status().isOk());
    }

    private static String id() { return UUID.randomUUID().toString(); }
}
