package com.gymapp.backend.rutina;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;

import com.gymapp.backend.cuenta.Nivel;
import com.gymapp.backend.cuenta.Usuario;
import com.gymapp.backend.cuenta.UsuarioRepository;
import com.gymapp.backend.seguridad.TokenService;

@SpringBootTest
@AutoConfigureMockMvc
@Transactional
class RutinaControllerTest {
    @Autowired MockMvc mvc;
    @Autowired UsuarioRepository usuarios;
    @Autowired TokenService tokens;

    private final String ruta = "/api/rutinas/" + UUID.randomUUID();
    private final String ejercicio = "d0e8f175-b9e6-5e60-92d2-90c779418b43";
    private final String a = fila(3);
    private final String b = fila(5);

    private String fila(int series) {
        return """
                {"id":"%s","ejercicioId":"%s","seriesObjetivo":%d,"notas":"Pausa"}
                """.formatted(UUID.randomUUID(), ejercicio, series);
    }

    private String cuenta() {
        String id = UUID.randomUUID().toString();
        Usuario u = usuarios.saveAndFlush(new Usuario(id, id + "@example.org", "Prueba", Nivel.INTERMEDIO));
        return "Bearer " + tokens.emitir(u);
    }

    private ResultActions guardar(String token, int version, String... filas) throws Exception {
        return mvc.perform(put(ruta).header("Authorization", token).contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"version":%d,"nombre":" Pierna ","diaSemana":2,"orden":1,"ejercicios":[%s]}
                        """.formatted(version, String.join(",", filas))));
    }

    @Test
    void conservaOrdenYEvitaDuplicadosAlReintentar() throws Exception {
        String t = cuenta();
        guardar(t, 0, a, b).andExpect(status().isOk()).andExpect(jsonPath("$.version").value(1));
        guardar(t, 0, a, b).andExpect(status().isOk()).andExpect(jsonPath("$.version").value(1));
        guardar(t, 1, b, a).andExpect(status().isOk()).andExpect(jsonPath("$.version").value(2));
        guardar(t, 1, b, a).andExpect(status().isOk()).andExpect(jsonPath("$.version").value(2));
        mvc.perform(get("/api/rutinas").header("Authorization", t))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].nombre").value("Pierna"))
                .andExpect(jsonPath("$[0].ejercicios.length()").value(2))
                .andExpect(jsonPath("$[0].ejercicios[0].seriesObjetivo").value(5));
        guardar(t, 2, a).andExpect(status().isOk()).andExpect(jsonPath("$.ejercicios.length()").value(1));
        guardar(t, 3, a, b).andExpect(status().isOk()).andExpect(jsonPath("$.ejercicios.length()").value(2));
    }

    @Test
    void rechazaEdicionesAntiguasYPropagaBorrados() throws Exception {
        String t = cuenta();
        guardar(t, 0, a).andExpect(status().isOk());
        guardar(t, 1, b).andExpect(status().isOk());
        guardar(t, 1, a).andExpect(status().isConflict());
        mvc.perform(delete(ruta + "?version=1").header("Authorization", t)).andExpect(status().isConflict());
        for (int i = 0; i < 2; i++) {
            mvc.perform(delete(ruta + "?version=2").header("Authorization", t))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.version").value(3));
        }
        guardar(t, 2, b).andExpect(status().isConflict());
        mvc.perform(get("/api/rutinas").header("Authorization", t))
                .andExpect(jsonPath("$[0].eliminada").value(true))
                .andExpect(jsonPath("$[0].ejercicios").isEmpty());
    }

    @Test
    void aislaCuentasYRechazaColisiones() throws Exception {
        String uno = cuenta(), dos = cuenta();
        guardar(uno, 0, a).andExpect(status().isOk());
        mvc.perform(get(ruta)).andExpect(status().isUnauthorized());
        mvc.perform(get(ruta).header("Authorization", dos)).andExpect(status().isNotFound());
        mvc.perform(get("/api/rutinas").header("Authorization", dos)).andExpect(jsonPath("$").isEmpty());
        mvc.perform(delete(ruta + "?version=1").header("Authorization", dos)).andExpect(status().isNotFound());
        guardar(dos, 0, b).andExpect(status().isConflict());
        mvc.perform(get(ruta).header("Authorization", uno)).andExpect(jsonPath("$.version").value(1))
                .andExpect(jsonPath("$.ejercicios[0].seriesObjetivo").value(3));
    }

    @Test
    void validaPlantillaYEjerciciosAntesDeGuardar() throws Exception {
        String t = cuenta();
        guardar(t, 0).andExpect(status().isBadRequest());
        guardar(t, 0, a, a).andExpect(status().isBadRequest());
        guardar(t, 0, fila(11)).andExpect(status().isBadRequest());
        guardar(t, 0, a.replace(ejercicio, UUID.randomUUID().toString())).andExpect(status().isBadRequest());
        mvc.perform(get(ruta).header("Authorization", t)).andExpect(status().isNotFound());
    }
}
