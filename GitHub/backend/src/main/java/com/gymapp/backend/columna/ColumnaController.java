package com.gymapp.backend.columna;

import java.util.List;
import java.util.UUID;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/columnas")
public class ColumnaController {
    private final ColumnaService servicio;

    public ColumnaController(ColumnaService servicio) {
        this.servicio = servicio;
    }

    public record Ficha(@NotBlank @Size(max = 50) String nombre,
            @NotNull @Pattern(regexp = "NUMERO|TEXTO") String tipo,
            @Size(max = 20) String unidad, @NotNull @Min(0) @Max(32767) Integer orden) {
        public Ficha {
            if (nombre != null) nombre = nombre.strip();
        }
    }

    public record Solicitud(@NotNull @PositiveOrZero Long version, @NotNull @Valid Ficha ficha) {}

    public record Columna(UUID id, long version, boolean eliminada, Ficha ficha) {}

    @GetMapping
    public List<Columna> listar(@AuthenticationPrincipal Jwt jwt) {
        return servicio.listar(jwt.getSubject());
    }

    @GetMapping("/{id}")
    public Columna obtener(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        return servicio.obtener(jwt.getSubject(), id);
    }

    @PutMapping("/{id}")
    public Columna guardar(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id,
            @Valid @RequestBody Solicitud solicitud) {
        return servicio.guardar(jwt.getSubject(), id, solicitud);
    }

    @DeleteMapping("/{id}")
    public Columna eliminar(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id, @RequestParam long version) {
        return servicio.eliminar(jwt.getSubject(), id, version);
    }
}
