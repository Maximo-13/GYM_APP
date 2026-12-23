package com.gymapp.backend.cuenta;

import java.math.BigDecimal;
import java.util.Map;
import java.util.Set;

import org.springframework.http.HttpStatus;

import com.gymapp.backend.comun.ApiException;
import com.gymapp.backend.cuenta.AuthDtos.PerfilRequest;

/** Un campo omitido conserva su valor. Un null explícito vacía un dato opcional. */
final class CambiosPerfil {
    private static final Set<String> EDITABLES = Set.of(
            "nombre", "nivel", "pesoCorporalKg", "objetivo", "diasPorSemana");

    private CambiosPerfil() {}

    static PerfilRequest combinar(Usuario usuario, Map<String, Object> cambios) {
        if (cambios.isEmpty() || !EDITABLES.containsAll(cambios.keySet())) {
            throw error("Envía solo campos editables del perfil y al menos uno");
        }
        return new PerfilRequest(
                texto(cambios.getOrDefault("nombre", usuario.getNombre()), "nombre"),
                nivel(cambios.getOrDefault("nivel", usuario.getNivel().name())),
                peso(cambios.getOrDefault("pesoCorporalKg", usuario.getPesoCorporalKg())),
                texto(cambios.getOrDefault("objetivo", usuario.getObjetivo()), "objetivo"),
                dias(cambios.getOrDefault("diasPorSemana", usuario.getDiasPorSemana())));
    }

    private static String texto(Object valor, String campo) {
        if (valor == null || valor instanceof String) return (String) valor;
        throw error("El campo " + campo + " debe ser texto");
    }

    private static Nivel nivel(Object valor) {
        if (valor == null) return null;
        try {
            return Nivel.valueOf(texto(valor, "nivel"));
        } catch (IllegalArgumentException e) {
            throw error("Elige PRINCIPIANTE, INTERMEDIO o AVANZADO");
        }
    }

    private static BigDecimal peso(Object valor) {
        if (valor == null) return null;
        if (valor instanceof Number n && Double.isFinite(n.doubleValue())) {
            return new BigDecimal(n.toString());
        }
        throw error("El peso debe ser un número");
    }

    private static Integer dias(Object valor) {
        if (valor == null) return null;
        if (valor instanceof Byte || valor instanceof Integer) return ((Number) valor).intValue();
        throw error("Los días por semana deben ser un número entero entre 1 y 7");
    }

    private static ApiException error(String mensaje) {
        return new ApiException(HttpStatus.BAD_REQUEST, mensaje);
    }
}
