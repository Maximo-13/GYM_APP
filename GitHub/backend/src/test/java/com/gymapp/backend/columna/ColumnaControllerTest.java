package com.gymapp.backend.columna;

import static org.assertj.core.api.Assertions.assertThat;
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
class ColumnaControllerTest {
    private static final String COLUMNAS = "/api/columnas";
    private static final String CATALOGO = "d0e8f175-b9e6-5e60-92d2-90c779418b43";
    private final String sesion = "/api/sesiones/" + UUID.randomUUID();
    private final String ejercicio = UUID.randomUUID().toString();
    private final String serie = UUID.randomUUID().toString();
    private final String numero = UUID.randomUUID().toString();
    private final String texto = UUID.randomUUID().toString();

    @Autowired MockMvc mvc;
    @Autowired UsuarioRepository usuarios;
    @Autowired TokenService tokens;
    @Autowired JdbcTemplate db;

    @Test
    void versionaOrdenaYProtegeDefinicionesPorCuenta() throws Exception {
        String a = cuenta(), b = cuenta();
        mvc.perform(get(COLUMNAS)).andExpect(status().isUnauthorized());
        columna(a, numero, 0, "Duración", "NUMERO", 1).andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(1));
        columna(a, numero, 0, "Duración", "NUMERO", 1).andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(1));
        columna(a, texto, 0, "Tempo", "TEXTO", 0).andExpect(status().isOk());
        mvc.perform(get(COLUMNAS).header("Authorization", a)).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id").value(texto)).andExpect(jsonPath("$[1].id").value(numero));
        mvc.perform(get(COLUMNAS).header("Authorization", b)).andExpect(jsonPath("$").isEmpty());
        mvc.perform(get(COLUMNAS + "/{id}", numero).header("Authorization", b)).andExpect(status().isNotFound());
        borrar(b, numero, 1).andExpect(status().isNotFound());
        columna(b, numero, 0, "Ajena", "NUMERO", 0).andExpect(status().isConflict());
        columna(a, numero, 1, "Descanso", "TEXTO", 1).andExpect(status().isBadRequest());
        columna(a, numero, 1, "Descanso", "NUMERO", 1).andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(2));
        columna(a, numero, 1, "Descanso", "NUMERO", 1).andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(2));
        borrar(a, numero, 1).andExpect(status().isConflict());
        borrar(a, numero, 2).andExpect(status().isOk()).andExpect(jsonPath("$.eliminada").value(true));
        borrar(a, numero, 2).andExpect(status().isOk()).andExpect(jsonPath("$.version").value(3));
        columna(a, numero, 3, "Descanso", "NUMERO", 1).andExpect(status().isConflict());
        mvc.perform(get(COLUMNAS + "/{id}", numero).header("Authorization", a)).andExpect(status().isOk())
                .andExpect(jsonPath("$.eliminada").value(true));
    }

    @Test
    void sincronizaValoresConVersionDeSesionYConservaLosDeClientesAnteriores() throws Exception {
        String a = cuenta();
        columna(a, numero, 0, "Descanso", "NUMERO", 0).andExpect(status().isOk());
        columna(a, texto, 0, "Tempo", "TEXTO", 1).andExpect(status().isOk());
        String numerico = numero("-15.50"), literal = texto("3-1-1");
        putJson(sesion, a, sesion(0, lista(numerico, literal), 10)).andExpect(status().isOk())
                .andExpect(jsonPath("$.datos.version").value(1))
                .andExpect(jsonPath("$.datos.ejercicios[0].series.length()").value(1))
                .andExpect(jsonPath("$.datos.ejercicios[0].series[0].valoresColumnas.length()").value(2));
        putJson(sesion, a, sesion(0, lista(literal, numero("-15.5")), 10)).andExpect(status().isOk())
                .andExpect(jsonPath("$.datos.version").value(1));
        putJson(sesion, a, sesion(1, "", 11)).andExpect(status().isOk())
                .andExpect(jsonPath("$.datos.version").value(2));
        putJson(sesion, a, sesion(1, ",\"valoresColumnas\":null", 11)).andExpect(status().isOk())
                .andExpect(jsonPath("$.datos.version").value(2));
        String valores = "$.sesiones[0].datos.ejercicios[0].series[0].valoresColumnas";
        mvc.perform(get("/api/sesiones").param("limite", "1").header("Authorization", a)).andExpect(status().isOk())
                .andExpect(jsonPath(valores + "[?(@.columnaId == '%s')].valorNumero".formatted(numero)).value(org.hamcrest.Matchers.contains(-15.5)))
                .andExpect(jsonPath(valores + "[?(@.columnaId == '%s')].valorTexto".formatted(texto)).value(org.hamcrest.Matchers.contains("3-1-1")));
        putJson(sesion, a, sesion(1, lista(), 11)).andExpect(status().isConflict());
        putJson(sesion, a, sesion(2, lista(), 11)).andExpect(status().isOk())
                .andExpect(jsonPath("$.datos.version").value(3))
                .andExpect(jsonPath("$.datos.ejercicios[0].series[0].valoresColumnas").isEmpty());
        assertThat(db.queryForObject("SELECT COUNT(*) FROM valor_columna WHERE serie_id=?", Integer.class, serie)).isZero();
    }

    @Test
    void rechazaValoresAjenosInvalidosODuplicadosSinModificarLaSesion() throws Exception {
        String a = cuenta(), b = cuenta();
        columna(a, numero, 0, "Carga", "NUMERO", 0).andExpect(status().isOk());
        columna(b, texto, 0, "Ajena", "TEXTO", 0).andExpect(status().isOk());
        putJson(sesion, a, sesion(0, lista(numero("99999999.99")), 10)).andExpect(status().isOk());
        for (String invalido : new String[]{lista(texto("Ajena")), lista(numero("1.001")),
                lista(numero("100000000")), lista(numero("1"), numero("2")), lista("null"),
                lista("{\"columnaId\":\"" + numero + "\",\"valorTexto\":\"incorrecto\"}"),
                lista("{\"columnaId\":\"" + numero + "\",\"valorNumero\":1,\"valorTexto\":\"ambos\"}")}) {
            putJson(sesion, a, sesion(1, invalido, 20)).andExpect(status().isBadRequest());
        }
        mvc.perform(get(sesion).header("Authorization", a)).andExpect(status().isOk())
                .andExpect(jsonPath("$.datos.version").value(1))
                .andExpect(jsonPath("$.datos.ejercicios[0].series[0].repeticiones").value(10))
                .andExpect(jsonPath("$.datos.ejercicios[0].series[0].valoresColumnas[0].valorNumero").value(99999999.99));
        mvc.perform(get(sesion).header("Authorization", b)).andExpect(status().isNotFound());
    }

    @Test
    void mantieneElHistorialDeColumnasBorradasYSeriesRestauradas() throws Exception {
        String a = cuenta();
        columna(a, texto, 0, "Tempo", "TEXTO", 0).andExpect(status().isOk());
        putJson(sesion, a, sesion(0, lista(texto("original")), 10)).andExpect(status().isOk());
        borrar(a, texto, 1).andExpect(status().isOk());
        putJson(sesion, a, sesion(1, lista(texto("en cola")), 10)).andExpect(status().isOk());
        putJson(sesion, a, "{\"version\":2,\"inicio\":\"2026-12-23T12:00:00Z\",\"ejercicios\":[]}")
                .andExpect(status().isOk()).andExpect(jsonPath("$.datos.ejercicios").isEmpty());
        putJson(sesion, a, sesion(3, "", 10)).andExpect(status().isOk())
                .andExpect(jsonPath("$.datos.ejercicios[0].series[0].valoresColumnas[0].valorTexto").value("en cola"));
    }

    private String cuenta() {
        String id = UUID.randomUUID().toString();
        return "Bearer " + tokens.emitir(usuarios.saveAndFlush(new Usuario(id, id + "@example.org", "Prueba", Nivel.INTERMEDIO)));
    }

    private ResultActions putJson(String ruta, String token, String cuerpo) throws Exception {
        return mvc.perform(put(ruta).header("Authorization", token).contentType(MediaType.APPLICATION_JSON).content(cuerpo));
    }

    private ResultActions columna(String token, String id, int version, String nombre, String tipo, int orden) throws Exception {
        return putJson(COLUMNAS + "/" + id, token, """
                {"version":%d,"ficha":{"nombre":"%s","tipo":"%s","orden":%d}}
                """.formatted(version, nombre, tipo, orden));
    }

    private ResultActions borrar(String token, String id, int version) throws Exception {
        return mvc.perform(delete(COLUMNAS + "/{id}", id).param("version", Integer.toString(version)).header("Authorization", token));
    }

    private String sesion(int version, String valores, int reps) {
        return """
                {"version":%d,"inicio":"2026-12-23T12:00:00Z","ejercicios":[{"id":"%s","ejercicioId":"%s",
                "series":[{"id":"%s","numero":1,"repeticiones":%d,"completada":true%s}]}]}
                """.formatted(version, ejercicio, CATALOGO, serie, reps, valores);
    }

    private String numero(String valor) { return "{\"columnaId\":\"%s\",\"valorNumero\":%s}".formatted(numero, valor); }
    private String texto(String valor) { return "{\"columnaId\":\"%s\",\"valorTexto\":\"%s\"}".formatted(texto, valor); }
    private String lista(String... valores) { return ",\"valoresColumnas\":[" + String.join(",", valores) + "]"; }
}
