package com.gymapp.backend.recuperacion;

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
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@AutoConfigureMockMvc
@Transactional
class RecuperacionControllerTest {
    private static final String RUTA = "/api/recuperacion/{musculo}";
    private static final String DESDE = "2026-12-21T05:00:00Z";
    private static final String HASTA = "2026-12-28T05:00:00Z";

    @Autowired MockMvc mvc;
    @Autowired UsuarioRepository usuarios;
    @Autowired TokenService tokens;
    @Autowired JdbcTemplate db;

    @Test
    void muestraPreguntasPorNivelYSoloCuentaSeriesDirectas() throws Exception {
        Cuenta principiante = cuenta(Nivel.PRINCIPIANTE), intermedio = cuenta(Nivel.INTERMEDIO), avanzado = cuenta(Nivel.AVANZADO);
        String musculo = musculo();
        String directo = fila(principiante, musculo, "1.00");
        for (int numero = 1; numero <= 13; numero++) serie(directo, numero, true);
        serie(directo, 14, false);
        serie(fila(principiante, musculo, "0.50"), 1, true);
        mvc.perform(periodo(get(RUTA, musculo), principiante)).andExpect(status().isOk())
                .andExpect(jsonPath("$.seriesDirectas").value(13))
                .andExpect(jsonPath("$.flujo").value("PRINCIPIANTE"))
                .andExpect(jsonPath("$.preguntaRecuperacion").value("¿Cómo sentiste la recuperación de este músculo después de entrenar?"))
                .andExpect(jsonPath("$.preguntaAjuste").value("¿Quieres mantener, hacer más o hacer menos series directas la próxima vez?"))
                .andExpect(jsonPath("$.respuesta").value(nullValue()));
        for (Cuenta cuenta : new Cuenta[]{intermedio, avanzado}) {
            mvc.perform(periodo(get(RUTA, musculo), cuenta)).andExpect(status().isOk())
                    .andExpect(jsonPath("$.seriesDirectas").value(0))
                    .andExpect(jsonPath("$.flujo").value("INTERMEDIO_AVANZADO"))
                    .andExpect(jsonPath("$.preguntaRecuperacion").value("¿Cómo se recuperó este músculo entre tus sesiones del período?"))
                    .andExpect(jsonPath("$.preguntaAjuste").value("¿Quieres mantener, subir o bajar el volumen de series directas en el próximo período?"));
        }
    }

    @Test
    void guardaRespuestaVersionadaYSuConteoSinCambiarElEntrenamiento() throws Exception {
        Cuenta a = cuenta(Nivel.PRINCIPIANTE), b = cuenta(Nivel.PRINCIPIANTE);
        String musculo = musculo();
        String fila = fila(a, musculo, "1.00");
        serie(fila, 1, true);
        guardar(a, musculo, 0, "REGULAR", "MANTENER").andExpect(status().isOk())
                .andExpect(jsonPath("$.respuesta.version").value(1))
                .andExpect(jsonPath("$.respuesta.seriesDirectasAlResponder").value(1));
        serie(fila, 2, true);
        guardar(a, musculo, 0, "REGULAR", "MANTENER").andExpect(status().isOk())
                .andExpect(jsonPath("$.seriesDirectas").value(2))
                .andExpect(jsonPath("$.respuesta.version").value(1))
                .andExpect(jsonPath("$.respuesta.seriesDirectasAlResponder").value(1));
        guardar(a, musculo, 0, "MALA", "BAJAR").andExpect(status().isConflict());
        guardar(a, musculo, 1, "MALA", "BAJAR").andExpect(status().isOk())
                .andExpect(jsonPath("$.respuesta.version").value(2))
                .andExpect(jsonPath("$.respuesta.seriesDirectasAlResponder").value(2));
        mvc.perform(periodo(get(RUTA, musculo), a)).andExpect(status().isOk())
                .andExpect(jsonPath("$.respuesta.recuperacion").value("MALA"))
                .andExpect(jsonPath("$.respuesta.ajuste").value("BAJAR"));
        mvc.perform(periodo(get(RUTA, musculo), b)).andExpect(status().isOk())
                .andExpect(jsonPath("$.respuesta").value(nullValue()));
        guardar(b, musculo, 0, "BUENA", "SUBIR").andExpect(status().isOk())
                .andExpect(jsonPath("$.respuesta.version").value(1))
                .andExpect(jsonPath("$.respuesta.seriesDirectasAlResponder").value(0));
        mvc.perform(get(RUTA, musculo).param("desde", DESDE).param("hasta", "2026-12-27T05:00:00Z")
                .header("Authorization", a.token())).andExpect(status().isOk())
                .andExpect(jsonPath("$.respuesta").value(nullValue()));
        assertThat(db.queryForObject("SELECT COUNT(*) FROM serie WHERE sesion_ejercicio_id=?", Integer.class, fila))
                .isEqualTo(2);
    }

    @Test
    void validaRespuestasPeriodoMusculoYCuentaActiva() throws Exception {
        Cuenta a = cuenta(Nivel.AVANZADO);
        String musculo = musculo();
        mvc.perform(get(RUTA, musculo).param("desde", DESDE).param("hasta", HASTA)).andExpect(status().isUnauthorized());
        mvc.perform(periodo(get(RUTA, UUID.randomUUID()), a)).andExpect(status().isNotFound());
        mvc.perform(get(RUTA, musculo).param("desde", DESDE).param("hasta", DESDE).header("Authorization", a.token()))
                .andExpect(status().isBadRequest());
        guardar(a, musculo, 0, "DESCONOCIDA", "MANTENER").andExpect(status().isBadRequest());
        guardar(a, musculo, 0, "BUENA", "OTRO").andExpect(status().isBadRequest());
        guardar(a, musculo, 1, "NO_SE", "NO_SE").andExpect(status().isConflict());
        guardar(a, musculo, 0, "NO_SE", "NO_SE").andExpect(status().isOk());
        db.update("UPDATE usuario SET deleted_at=CURRENT_TIMESTAMP(3) WHERE id=?", a.id());
        mvc.perform(periodo(get(RUTA, musculo), a)).andExpect(status().isUnauthorized());
    }

    private record Cuenta(String id, String token) {}

    private Cuenta cuenta(Nivel nivel) {
        String id = UUID.randomUUID().toString();
        var usuario = usuarios.saveAndFlush(new Usuario(id, id + "@example.org", "Prueba", nivel));
        return new Cuenta(id, "Bearer " + tokens.emitir(usuario));
    }

    private String musculo() {
        return db.queryForObject("SELECT id FROM musculo ORDER BY id LIMIT 1", String.class);
    }

    private String fila(Cuenta cuenta, String musculo, String factor) {
        String sesion = UUID.randomUUID().toString(), ejercicio = UUID.randomUUID().toString(), fila = UUID.randomUUID().toString();
        db.update("INSERT INTO sesion(id,usuario_id,inicio) VALUES(?,?,?)", sesion, cuenta.id(), "2026-12-23 12:00:00");
        db.update("INSERT INTO ejercicio(id,usuario_id,nombre) VALUES(?,?,?)", ejercicio, cuenta.id(), "Propio");
        db.update("INSERT INTO ejercicio_musculo(ejercicio_id,musculo_id,factor) VALUES(?,?,?)", ejercicio, musculo, factor);
        db.update("INSERT INTO sesion_ejercicio(id,sesion_id,ejercicio_id) VALUES(?,?,?)", fila, sesion, ejercicio);
        return fila;
    }

    private void serie(String fila, int numero, boolean completada) {
        db.update("INSERT INTO serie(id,sesion_ejercicio_id,numero,completada) VALUES(?,?,?,?)",
                UUID.randomUUID().toString(), fila, numero, completada);
    }

    private MockHttpServletRequestBuilder periodo(MockHttpServletRequestBuilder peticion, Cuenta cuenta) {
        return peticion.param("desde", DESDE).param("hasta", HASTA).header("Authorization", cuenta.token());
    }

    private ResultActions guardar(Cuenta cuenta, String musculo, int version, String recuperacion, String ajuste) throws Exception {
        return mvc.perform(periodo(put(RUTA, musculo), cuenta).contentType(MediaType.APPLICATION_JSON).content("""
                {"version":%d,"recuperacion":"%s","ajuste":"%s"}
                """.formatted(version, recuperacion, ajuste)));
    }
}
