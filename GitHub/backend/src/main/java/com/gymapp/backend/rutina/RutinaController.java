package com.gymapp.backend.rutina;

import java.util.List;
import java.util.UUID;

import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;

@RestController
@RequestMapping("/api/rutinas")
public class RutinaController {
    private final RutinaService servicio;

    public RutinaController(RutinaService servicio) {
        this.servicio = servicio;
    }

    public record Fila(@NotNull UUID id, @NotNull UUID ejercicioId,
            @Min(1) @Max(10) Integer seriesObjetivo, @Size(max = 16000) String notas) {}

    public record Plantilla(@NotNull @PositiveOrZero Long version,
            @NotBlank @Size(max = 100) String nombre, @Min(1) @Max(7) Integer diaSemana,
            @Min(0) @Max(32767) int orden,
            @NotEmpty @Size(max = 32768) List<@NotNull @Valid Fila> ejercicios) {
        public Plantilla {
            if (nombre != null) nombre = nombre.strip();
        }
    }

    public record Rutina(UUID id, long version, boolean eliminada, String nombre,
            Integer diaSemana, int orden, List<Fila> ejercicios) {}

    @GetMapping
    public List<Rutina> listar(@AuthenticationPrincipal Jwt jwt) {
        return servicio.listar(jwt.getSubject());
    }

    @GetMapping("/{id}")
    public Rutina obtener(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        return servicio.obtener(jwt.getSubject(), id);
    }

    @PutMapping("/{id}")
    public Rutina guardar(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id,
            @Valid @RequestBody Plantilla datos) {
        return servicio.guardar(jwt.getSubject(), id, datos);
    }

    @DeleteMapping("/{id}")
    public Rutina eliminar(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id, @RequestParam long version) {
        return servicio.eliminar(jwt.getSubject(), id, version);
    }
}
