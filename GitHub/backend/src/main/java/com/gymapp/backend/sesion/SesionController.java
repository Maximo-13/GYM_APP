package com.gymapp.backend.sesion;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/sesiones")
public class SesionController {
    private final SesionService servicio;

    public SesionController(SesionService servicio) { this.servicio = servicio; }

    public record Serie(@NotNull UUID id, @Min(1) @Max(127) int numero,
            @DecimalMin("0") @DecimalMax("9999.99") @Digits(integer=4, fraction=2) BigDecimal pesoKg,
            @Min(0) @Max(32767) Integer repeticiones, @Min(0) @Max(10) Integer rir,
            boolean completada, @Size(max=16000) String notas) {
        public Serie { if (pesoKg != null) pesoKg = pesoKg.stripTrailingZeros(); }
    }

    public record Ejercicio(@NotNull UUID id, @NotNull UUID ejercicioId,
            @Size(max=16000) String notas, @NotNull @Size(max=127) List<@NotNull @Valid Serie> series) {}

    public record Datos(@NotNull @PositiveOrZero Long version, UUID rutinaId, @NotNull Instant inicio, Instant fin,
            @Min(1) @Max(5) Integer energia, @Min(1) @Max(5) Integer estres,
            @Min(1) @Max(5) Integer alimentacion, @Size(max=16000) String notas,
            @NotNull @Size(max=32768) List<@NotNull @Valid Ejercicio> ejercicios) {}

    public record Sesion(UUID id, boolean eliminada, Datos datos) {}
    public record Pagina(List<Sesion> sesiones, String siguienteCursor) {}

    @GetMapping(params = {"!limite", "!cursor"})
    public List<Sesion> listar(@AuthenticationPrincipal Jwt jwt) { return servicio.listar(jwt.getSubject()); }

    @GetMapping(params = "limite")
    public Pagina paginar(@AuthenticationPrincipal Jwt jwt, @RequestParam int limite,
            @RequestParam(required = false) String cursor) {
        return servicio.paginar(jwt.getSubject(), limite, cursor);
    }

    @GetMapping(params = {"cursor", "!limite"})
    public Pagina continuar(@AuthenticationPrincipal Jwt jwt, @RequestParam String cursor) {
        return servicio.paginar(jwt.getSubject(), 50, cursor);
    }

    @GetMapping("/{id}")
    public Sesion obtener(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        return servicio.obtener(jwt.getSubject(), id);
    }

    @PutMapping("/{id}")
    public Sesion guardar(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id, @Valid @RequestBody Datos datos) {
        return servicio.guardar(jwt.getSubject(), id, datos);
    }

    @DeleteMapping("/{id}")
    public Sesion eliminar(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id, @RequestParam long version) {
        return servicio.eliminar(jwt.getSubject(), id, version);
    }
}
