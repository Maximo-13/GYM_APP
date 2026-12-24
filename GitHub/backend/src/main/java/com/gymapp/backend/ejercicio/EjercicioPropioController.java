package com.gymapp.backend.ejercicio;

import java.util.List;
import java.util.UUID;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/ejercicios/propios")
public class EjercicioPropioController {
    private final EjercicioPropioService servicio;

    public EjercicioPropioController(EjercicioPropioService servicio) {
        this.servicio = servicio;
    }

    public record Ficha(@NotBlank @Size(max = 150) String nombre, UUID musculoId, UUID patronArticularId,
            @Pattern(regexp = "ESTIRADO|ACORTADO|NEUTRO") String enfasis,
            @Size(max = 50) String equipo, @Size(max = 16000) String notas) {
        public Ficha {
            if (nombre != null) nombre = nombre.strip();
        }
    }

    public record Solicitud(@NotNull @PositiveOrZero Long version, @NotNull @Valid Ficha ficha) {}

    public record Ejercicio(UUID id, long version, boolean eliminado, Ficha ficha) {}

    @GetMapping
    public List<Ejercicio> listar(@AuthenticationPrincipal Jwt jwt) {
        return servicio.listar(jwt.getSubject());
    }

    @GetMapping("/{id}")
    public Ejercicio obtener(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        return servicio.obtener(jwt.getSubject(), id);
    }

    @PutMapping("/{id}")
    public Ejercicio guardar(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id,
            @Valid @RequestBody Solicitud solicitud) {
        return servicio.guardar(jwt.getSubject(), id, solicitud);
    }

    @DeleteMapping("/{id}")
    public Ejercicio eliminar(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id, @RequestParam long version) {
        return servicio.eliminar(jwt.getSubject(), id, version);
    }
}
