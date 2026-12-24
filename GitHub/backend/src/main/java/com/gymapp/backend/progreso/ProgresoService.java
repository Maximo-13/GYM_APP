package com.gymapp.backend.progreso;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;

import com.gymapp.backend.comun.ApiException;
import com.gymapp.backend.progreso.ProgresoController.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly = true)
public class ProgresoService {
    private static final Instant MINIMO_MYSQL = Instant.parse("1000-01-01T00:00:00Z");
    private static final Instant MAXIMO_MYSQL = Instant.parse("9999-12-31T23:59:59.999Z");
    private static final Duration PERIODO_MAXIMO = Duration.ofDays(366);
    private static final String SERIES_COMPLETADAS = """
            FROM sesion s
            JOIN sesion_ejercicio se ON se.sesion_id=s.id AND se.deleted_at IS NULL
            JOIN ejercicio e ON e.id=se.ejercicio_id AND (e.usuario_id IS NULL OR e.usuario_id=s.usuario_id)
            JOIN serie sr ON sr.sesion_ejercicio_id=se.id AND sr.deleted_at IS NULL AND sr.completada=TRUE
            """;
    private static final String PERIODO = """
            WHERE s.usuario_id=? AND s.deleted_at IS NULL AND s.inicio>=? AND s.inicio<?
            """;

    private final JdbcTemplate db;

    public ProgresoService(JdbcTemplate db) {
        this.db = db;
    }

    public Historial historial(String usuario, UUID ejercicio, Instant desde, Instant hasta, int pagina, int limite) {
        cuentaActiva(usuario);
        validarPeriodo(desde, hasta);
        if (pagina < 0 || limite < 1 || limite > 100) {
            throw invalido("La página empieza en 0 y el límite debe estar entre 1 y 100");
        }
        if (db.queryForList("SELECT id FROM ejercicio WHERE id=? AND (usuario_id IS NULL OR usuario_id=?)",
                String.class, ejercicio.toString(), usuario).isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Ejercicio no encontrado");
        }

        var series = db.query("""
                SELECT s.id AS sesion_id, se.id AS fila_id, sr.id AS serie_id, s.inicio, s.fin,
                       sr.numero, sr.peso_kg, sr.repeticiones, sr.rir, sr.notas
                """ + SERIES_COMPLETADAS + PERIODO + """
                AND se.ejercicio_id=?
                ORDER BY s.inicio DESC, s.id, se.orden, se.id, sr.numero, sr.id
                LIMIT ? OFFSET ?
                """, this::serie, usuario, utc(desde), utc(hasta), ejercicio.toString(), limite + 1, (long) pagina * limite);
        boolean hayMas = series.size() > limite;
        return new Historial(ejercicio, desde, hasta, pagina, limite, hayMas,
                List.copyOf(series.subList(0, Math.min(series.size(), limite))));
    }

    public Volumen volumen(String usuario, Instant desde, Instant hasta) {
        cuentaActiva(usuario);
        validarPeriodo(desde, hasta);
        LocalDateTime inicio = utc(desde), fin = utc(hasta);
        Totales totales = db.queryForObject("""
                SELECT COUNT(*) AS series, COALESCE(SUM(sr.repeticiones), 0) AS repeticiones,
                       COUNT(sr.peso_kg * sr.repeticiones) AS series_con_tonelaje,
                       COALESCE(SUM(sr.peso_kg * sr.repeticiones), 0) AS tonelaje
                """ + SERIES_COMPLETADAS + PERIODO, (rs, fila) -> new Totales(rs.getLong("series"),
                rs.getLong("repeticiones"), rs.getLong("series_con_tonelaje"), rs.getBigDecimal("tonelaje")),
                usuario, inicio, fin);

        var musculos = db.query("""
                SELECT m.id, m.nombre, COUNT(CASE WHEN em.factor=1 THEN 1 END) AS directas,
                       SUM(em.factor) AS efectivas,
                       COUNT(CASE WHEN em.factor=1 THEN sr.peso_kg * sr.repeticiones END) AS directas_con_tonelaje,
                       COALESCE(SUM(CASE WHEN em.factor=1 THEN sr.peso_kg * sr.repeticiones END), 0) AS tonelaje
                """ + SERIES_COMPLETADAS + """
                JOIN ejercicio_musculo em ON em.ejercicio_id=e.id
                JOIN musculo m ON m.id=em.musculo_id
                """ + PERIODO + " GROUP BY m.id, m.nombre ORDER BY m.nombre, m.id",
                (rs, fila) -> new VolumenMusculo(uuid(rs, "id"), rs.getString("nombre"), rs.getLong("directas"),
                        rs.getBigDecimal("efectivas"), rs.getLong("directas_con_tonelaje"), rs.getBigDecimal("tonelaje")),
                usuario, inicio, fin);
        return new Volumen(desde, hasta, totales, musculos);
    }

    private SerieHistorica serie(ResultSet rs, int fila) throws SQLException {
        LocalDateTime fin = rs.getObject("fin", LocalDateTime.class);
        return new SerieHistorica(uuid(rs, "sesion_id"), uuid(rs, "fila_id"), uuid(rs, "serie_id"),
                rs.getObject("inicio", LocalDateTime.class).toInstant(ZoneOffset.UTC),
                fin == null ? null : fin.toInstant(ZoneOffset.UTC), rs.getInt("numero"), rs.getBigDecimal("peso_kg"),
                rs.getObject("repeticiones", Integer.class), rs.getObject("rir", Integer.class), rs.getString("notas"));
    }

    private void cuentaActiva(String usuario) {
        if (db.queryForList("SELECT id FROM usuario WHERE id=? AND deleted_at IS NULL", String.class, usuario).isEmpty()) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "La cuenta ya no existe");
        }
    }

    private void validarPeriodo(Instant desde, Instant hasta) {
        if (desde.isBefore(MINIMO_MYSQL) || hasta.isAfter(MAXIMO_MYSQL) || !desde.isBefore(hasta)
                || Duration.between(desde, hasta).compareTo(PERIODO_MAXIMO) > 0
                || desde.getNano() % 1_000_000 != 0 || hasta.getNano() % 1_000_000 != 0) {
            throw invalido("Usa un período válido de hasta 366 días con precisión de milisegundos");
        }
    }

    private static UUID uuid(ResultSet rs, String columna) throws SQLException {
        return UUID.fromString(rs.getString(columna));
    }

    private static LocalDateTime utc(Instant instante) {
        return LocalDateTime.ofInstant(instante, ZoneOffset.UTC);
    }

    private static ApiException invalido(String mensaje) {
        return new ApiException(HttpStatus.BAD_REQUEST, mensaje);
    }
}
