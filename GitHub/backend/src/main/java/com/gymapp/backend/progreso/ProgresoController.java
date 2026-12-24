package com.gymapp.backend.progreso;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/progreso")
public class ProgresoController {
    private final ProgresoService servicio;

    public ProgresoController(ProgresoService servicio) {
        this.servicio = servicio;
    }

    public record SerieHistorica(UUID sesionId, UUID sesionEjercicioId, UUID serieId, Instant inicio, Instant fin,
            int numero, BigDecimal pesoKg, Integer repeticiones, Integer rir, String notas) {}

    public record Historial(UUID ejercicioId, Instant desde, Instant hasta, int pagina, int limite,
            boolean hayMas, List<SerieHistorica> series) {}

    public record Totales(long seriesCompletadas, long repeticionesTotales, long seriesConTonelaje,
            BigDecimal tonelajeKg) {}

    public record VolumenMusculo(UUID musculoId, String nombre, long seriesDirectas,
            BigDecimal seriesEfectivas, long seriesDirectasConTonelaje, BigDecimal tonelajeDirectoKg) {}

    public record Volumen(Instant desde, Instant hasta, Totales totales, List<VolumenMusculo> musculos) {}

    @GetMapping("/ejercicios/{id}/historial")
    public Historial historial(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id,
            @RequestParam Instant desde, @RequestParam Instant hasta,
            @RequestParam(defaultValue = "0") int pagina, @RequestParam(defaultValue = "50") int limite) {
        return servicio.historial(jwt.getSubject(), id, desde, hasta, pagina, limite);
    }

    @GetMapping("/volumen")
    public Volumen volumen(@AuthenticationPrincipal Jwt jwt, @RequestParam Instant desde, @RequestParam Instant hasta) {
        return servicio.volumen(jwt.getSubject(), desde, hasta);
    }
}
