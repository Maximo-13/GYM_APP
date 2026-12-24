package com.gymapp.backend.portabilidad;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

import com.gymapp.backend.columna.ColumnaController;
import com.gymapp.backend.ejercicio.EjercicioPropioController;
import com.gymapp.backend.rutina.RutinaController.Fila;
import com.gymapp.backend.sesion.SesionController;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/entrenamientos")
public class PortabilidadController {
    private final PortabilidadService servicio;

    public PortabilidadController(PortabilidadService servicio) {
        this.servicio = servicio;
    }

    public record Factor(@NotNull UUID musculoId,
            @NotNull @DecimalMin("0.01") @DecimalMax("1.00") @Digits(integer = 1, fraction = 2) BigDecimal factor) {
        public Factor {
            if (factor != null) factor = factor.stripTrailingZeros();
        }
    }

    public record EjercicioPropio(@NotNull UUID id, boolean eliminado, @NotNull @Valid EjercicioPropioController.Ficha ficha,
            @NotNull List<@NotNull @Valid Factor> factores) {}

    public record Columna(@NotNull UUID id, boolean eliminada, @NotNull @Valid ColumnaController.Ficha ficha) {}

    public record Rutina(@NotNull UUID id, boolean eliminada, @NotBlank @Size(max = 100) String nombre,
            @Min(1) @Max(7) Integer diaSemana, @Min(0) @Max(32767) int orden,
            @NotNull @Size(max = 32768) List<@NotNull @Valid Fila> ejercicios) {
        public Rutina {
            if (nombre != null) nombre = nombre.strip();
        }
    }

    public record Entrenamiento(@NotNull UUID id, @NotNull @Valid SesionController.Datos datos) {}

    public record Paquete(@NotNull @Min(1) @Max(1) Integer formato,
            @NotNull List<@NotNull @Valid EjercicioPropio> ejerciciosPropios,
            @NotNull List<@NotNull @Valid Columna> columnas,
            @NotNull List<@NotNull @Valid Rutina> rutinas,
            @NotNull List<@NotNull @Valid Entrenamiento> sesiones) {}

    public record Resultado(UUID importacionId, boolean repetida, int ejerciciosPropios, int columnas, int rutinas,
            int sesiones, long series, long valoresColumna) {}

    @GetMapping("/exportacion")
    public ResponseEntity<Paquete> exportar(@AuthenticationPrincipal Jwt jwt) {
        return ResponseEntity.ok().header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"gymapp-entrenamientos.json\"")
                .body(servicio.exportar(jwt.getSubject()));
    }

    @PutMapping("/importaciones/{id}")
    public Resultado importar(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id, @Valid @RequestBody Paquete paquete) {
        return servicio.importar(jwt.getSubject(), id, paquete);
    }
}
