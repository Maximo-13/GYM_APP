package com.gymapp.backend.recuperacion;

import java.time.Instant;
import java.util.UUID;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.PositiveOrZero;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/recuperacion")
public class RecuperacionController {
    private final RecuperacionService servicio;

    public RecuperacionController(RecuperacionService servicio) {
        this.servicio = servicio;
    }

    public enum Flujo { PRINCIPIANTE, INTERMEDIO_AVANZADO }

    public record Solicitud(@NotNull @PositiveOrZero Long version,
            @NotNull @Pattern(regexp = "BUENA|REGULAR|MALA|NO_SE") String recuperacion,
            @NotNull @Pattern(regexp = "MANTENER|SUBIR|BAJAR|NO_SE") String ajuste) {}

    public record Respuesta(long version, String recuperacion, String ajuste, long seriesDirectasAlResponder) {}

    public record Seguimiento(UUID musculoId, String musculo, Instant desde, Instant hasta, long seriesDirectas,
            Flujo flujo, String preguntaRecuperacion, String preguntaAjuste, Respuesta respuesta) {}

    @GetMapping("/{musculoId}")
    public Seguimiento obtener(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID musculoId,
            @RequestParam Instant desde, @RequestParam Instant hasta) {
        return servicio.obtener(jwt.getSubject(), musculoId, desde, hasta);
    }

    @PutMapping("/{musculoId}")
    public Seguimiento guardar(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID musculoId,
            @RequestParam Instant desde, @RequestParam Instant hasta, @Valid @RequestBody Solicitud solicitud) {
        return servicio.guardar(jwt.getSubject(), musculoId, desde, hasta, solicitud);
    }
}
