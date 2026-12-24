package com.gymapp.backend.progreso;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.math.BigDecimal;
import java.util.UUID;

import com.gymapp.backend.cuenta.Nivel;
import com.gymapp.backend.cuenta.Usuario;
import com.gymapp.backend.cuenta.UsuarioRepository;
import com.gymapp.backend.seguridad.TokenService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@AutoConfigureMockMvc
@Transactional
class ProgresoControllerTest {
    private static final String VOLUMEN = "/api/progreso/volumen";
    private static final String DESDE = "2026-12-21T05:00:00Z";
    private static final String HASTA = "2026-12-28T05:00:00Z";
    private static final String CATALOGO = "d0e8f175-b9e6-5e60-92d2-90c779418b43";

    @Autowired MockMvc mvc;
    @Autowired UsuarioRepository usuarios;
    @Autowired TokenService tokens;
    @Autowired JdbcTemplate db;

    @Test
    void calculaSeriesDirectasEfectivasYTonelajeSinDuplicarElTotal() throws Exception {
        Cuenta a = cuenta(), b = cuenta();
        String ejercicio = ejercicio(a, true);
        String sinClasificar = ejercicio(a, false);
        var musculos = db.queryForList("SELECT id FROM musculo ORDER BY nombre, id LIMIT 2", String.class);
        db.update("INSERT INTO ejercicio_musculo(ejercicio_id,musculo_id,factor) VALUES(?,?,1.00),(?,?,0.50)",
                ejercicio, musculos.getFirst(), ejercicio, musculos.getLast());
        String sesion = sesion(a, "2026-12-21 05:00:00.000", false);
        String fila = fila(sesion, ejercicio, false);
        for (int i = 1; i <= 12; i++) serie(fila, i, "10", 5, true, false);
        serie(fila, 13, null, 5, true, false);
        serie(fila, 14, "50", 50, false, false);
        serie(fila, 15, "50", 50, true, true);
        serie(fila(sesion, sinClasificar, false), 1, "10", 2, true, false);
        serie(fila(sesion, ejercicio, true), 1, "50", 50, true, false);
        serie(fila(sesion(a, "2026-12-22 05:00:00", true), ejercicio, false), 1, "50", 50, true, false);
        serie(fila(sesion(a, "2026-12-21 04:59:59.999", false), ejercicio, false), 1, "50", 50, true, false);
        serie(fila(sesion(a, "2026-12-28 05:00:00.000", false), ejercicio, false), 1, "50", 50, true, false);
        serie(fila(sesion(b, "2026-12-21 05:00:00.000", false), CATALOGO, false), 1, "50", 50, true, false);

        mvc.perform(periodo(VOLUMEN, a)).andExpect(status().isOk())
                .andExpect(jsonPath("$.totales.seriesCompletadas").value(14))
                .andExpect(jsonPath("$.totales.repeticionesTotales").value(67))
                .andExpect(jsonPath("$.totales.seriesConTonelaje").value(13))
                .andExpect(jsonPath("$.totales.tonelajeKg").value(620.0))
                .andExpect(jsonPath("$.musculos.length()").value(2))
                .andExpect(jsonPath("$.musculos[0].musculoId").value(musculos.getFirst()))
                .andExpect(jsonPath("$.musculos[0].seriesDirectas").value(13))
                .andExpect(jsonPath("$.musculos[0].seriesDirectasConTonelaje").value(12))
                .andExpect(jsonPath("$.musculos[0].seriesEfectivas").value(13.0))
                .andExpect(jsonPath("$.musculos[0].tonelajeDirectoKg").value(600.0))
                .andExpect(jsonPath("$.musculos[1].seriesDirectas").value(0))
                .andExpect(jsonPath("$.musculos[1].seriesEfectivas").value(6.5));
    }

    @Test
    void paginaElHistorialDeEjerciciosPropiosBorradosSinMezclarCuentas() throws Exception {
        Cuenta a = cuenta(), b = cuenta();
        String id = ejercicio(a, true);
        String despues = fila(sesion(a, "2026-12-26 12:00:00.001", false), id, false);
        String primera = serie(despues, 1, "10.25", 10, true, false);
        String segunda = serie(despues, 2, "12", 8, true, false);
        String antes = fila(sesion(a, "2026-12-25 12:00:00", false), id, false);
        String tercera = serie(antes, 1, "9", 12, true, false);
        serie(antes, 2, "9", 13, false, false);
        String ruta = "/api/progreso/ejercicios/" + id + "/historial";

        mvc.perform(periodo(ruta, a).param("limite", "2")).andExpect(status().isOk())
                .andExpect(jsonPath("$.hayMas").value(true))
                .andExpect(jsonPath("$.series.length()").value(2))
                .andExpect(jsonPath("$.series[0].serieId").value(primera))
                .andExpect(jsonPath("$.series[0].inicio").value("2026-12-26T12:00:00.001Z"))
                .andExpect(jsonPath("$.series[0].pesoKg").value(10.25))
                .andExpect(jsonPath("$.series[1].serieId").value(segunda));
        mvc.perform(periodo(ruta, a).param("limite", "2").param("pagina", "1")).andExpect(status().isOk())
                .andExpect(jsonPath("$.hayMas").value(false))
                .andExpect(jsonPath("$.series[0].serieId").value(tercera));
        mvc.perform(periodo(ruta, b)).andExpect(status().isNotFound());
        mvc.perform(periodo("/api/progreso/ejercicios/" + CATALOGO + "/historial", a))
                .andExpect(status().isOk()).andExpect(jsonPath("$.series").isEmpty());
    }

    @Test
    void validaPeriodosPaginacionYCuentasActivas() throws Exception {
        Cuenta a = cuenta();
        mvc.perform(get(VOLUMEN).param("desde", DESDE).param("hasta", HASTA)).andExpect(status().isUnauthorized());
        mvc.perform(periodo(VOLUMEN, a)).andExpect(status().isOk())
                .andExpect(jsonPath("$.totales.seriesCompletadas").value(0))
                .andExpect(jsonPath("$.musculos").isEmpty());
        for (String hasta : new String[]{DESDE, "2028-01-01T00:00:00Z", "2026-12-28T05:00:00.0001Z", "incorrecta"}) {
            mvc.perform(get(VOLUMEN).param("desde", DESDE).param("hasta", hasta).header("Authorization", a.token()))
                    .andExpect(status().isBadRequest());
        }
        String ruta = "/api/progreso/ejercicios/" + CATALOGO + "/historial";
        mvc.perform(periodo(ruta, a).param("pagina", "-1")).andExpect(status().isBadRequest());
        mvc.perform(periodo(ruta, a).param("limite", "101")).andExpect(status().isBadRequest());
        db.update("UPDATE usuario SET deleted_at=CURRENT_TIMESTAMP(3) WHERE id=?", a.id());
        mvc.perform(periodo(VOLUMEN, a)).andExpect(status().isUnauthorized());
    }

    private record Cuenta(String id, String token) {}

    private Cuenta cuenta() {
        String id = UUID.randomUUID().toString();
        var usuario = usuarios.saveAndFlush(new Usuario(id, id + "@example.org", "Prueba", Nivel.PRINCIPIANTE));
        return new Cuenta(id, "Bearer " + tokens.emitir(usuario));
    }

    private MockHttpServletRequestBuilder periodo(String ruta, Cuenta cuenta) {
        return get(ruta).param("desde", DESDE).param("hasta", HASTA).header("Authorization", cuenta.token());
    }

    private String ejercicio(Cuenta cuenta, boolean borrado) {
        String id = UUID.randomUUID().toString();
        db.update("INSERT INTO ejercicio(id,usuario_id,nombre,deleted_at) VALUES(?,?,?,IF(?,CURRENT_TIMESTAMP(3),NULL))",
                id, cuenta.id(), "Propio", borrado);
        return id;
    }

    private String sesion(Cuenta cuenta, String inicio, boolean borrada) {
        String id = UUID.randomUUID().toString();
        db.update("INSERT INTO sesion(id,usuario_id,inicio,deleted_at) VALUES(?,?,?,IF(?,CURRENT_TIMESTAMP(3),NULL))",
                id, cuenta.id(), inicio, borrada);
        return id;
    }

    private String fila(String sesion, String ejercicio, boolean borrada) {
        String id = UUID.randomUUID().toString();
        db.update("INSERT INTO sesion_ejercicio(id,sesion_id,ejercicio_id,deleted_at) VALUES(?,?,?,IF(?,CURRENT_TIMESTAMP(3),NULL))",
                id, sesion, ejercicio, borrada);
        return id;
    }

    private String serie(String fila, int numero, String peso, Integer reps, boolean completada, boolean borrada) {
        String id = UUID.randomUUID().toString();
        db.update("""
                INSERT INTO serie(id,sesion_ejercicio_id,numero,peso_kg,repeticiones,completada,deleted_at)
                VALUES(?,?,?,?,?,?,IF(?,CURRENT_TIMESTAMP(3),NULL))
                """, id, fila, numero, peso == null ? null : new BigDecimal(peso), reps, completada, borrada);
        return id;
    }
}
