package com.gymapp.backend.recuperacion;

import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.UUID;

import com.gymapp.backend.comun.ApiException;
import com.gymapp.backend.cuenta.Nivel;
import com.gymapp.backend.progreso.ProgresoController.VolumenMusculo;
import com.gymapp.backend.progreso.ProgresoService;
import com.gymapp.backend.recuperacion.RecuperacionController.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
public class RecuperacionService {
    private static final String CLAVE = "usuario_id=? AND musculo_id=? AND desde=? AND hasta=?";
    private final JdbcTemplate db;
    private final ProgresoService progreso;

    public RecuperacionService(JdbcTemplate db, ProgresoService progreso) {
        this.db = db;
        this.progreso = progreso;
    }

    @Transactional(readOnly = true)
    public Seguimiento obtener(String usuario, UUID musculo, Instant desde, Instant hasta) {
        Nivel nivel = nivel(usuario, false);
        Contexto contexto = contexto(usuario, musculo, desde, hasta, nivel);
        return contexto.seguimiento(buscar(usuario, musculo, desde, hasta));
    }

    public Seguimiento guardar(String usuario, UUID musculo, Instant desde, Instant hasta, Solicitud solicitud) {
        Nivel nivel = nivel(usuario, true);
        Contexto contexto = contexto(usuario, musculo, desde, hasta, nivel);
        Respuesta actual = buscar(usuario, musculo, desde, hasta);
        long version = solicitud.version();
        if (actual == null) {
            if (version != 0) throw conflicto();
            db.update("""
                    INSERT INTO seguimiento_recuperacion(usuario_id,musculo_id,desde,hasta,recuperacion,ajuste,series_directas)
                    VALUES(?,?,?,?,?,?,?)
                    """, usuario, musculo.toString(), utc(desde), utc(hasta),
                    solicitud.recuperacion(), solicitud.ajuste(), contexto.seriesDirectas());
        } else {
            if (version > actual.version()) throw conflicto();
            if (actual.recuperacion().equals(solicitud.recuperacion()) && actual.ajuste().equals(solicitud.ajuste())) {
                return contexto.seguimiento(actual);
            }
            if (version != actual.version()) throw conflicto();
            int filas = db.update("""
                    UPDATE seguimiento_recuperacion SET recuperacion=?, ajuste=?, series_directas=?, version=version+1
                    WHERE
                    """ + CLAVE + " AND version=?", solicitud.recuperacion(), solicitud.ajuste(), contexto.seriesDirectas(),
                    usuario, musculo.toString(), utc(desde), utc(hasta), version);
            if (filas != 1) throw conflicto();
        }
        return contexto.seguimiento(new Respuesta(version + 1, solicitud.recuperacion(), solicitud.ajuste(),
                contexto.seriesDirectas()));
    }

    private Nivel nivel(String usuario, boolean escritura) {
        String sql = "SELECT nivel FROM usuario WHERE id=? AND deleted_at IS NULL";
        return db.queryForList(sql + (escritura ? " FOR UPDATE" : ""), String.class, usuario).stream()
                .findFirst().map(Nivel::valueOf)
                .orElseThrow(() -> new ApiException(HttpStatus.UNAUTHORIZED, "La cuenta ya no existe"));
    }

    private Contexto contexto(String usuario, UUID musculo, Instant desde, Instant hasta, Nivel nivel) {
        var volumen = progreso.volumen(usuario, desde, hasta);
        String nombre = db.queryForList("SELECT nombre FROM musculo WHERE id=?", String.class, musculo.toString())
                .stream().findFirst().orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Músculo no encontrado"));
        long directas = volumen.musculos().stream().filter(fila -> fila.musculoId().equals(musculo))
                .mapToLong(VolumenMusculo::seriesDirectas).findFirst().orElse(0);
        return new Contexto(musculo, nombre, desde, hasta, directas,
                nivel == Nivel.PRINCIPIANTE ? Flujo.PRINCIPIANTE : Flujo.INTERMEDIO_AVANZADO);
    }

    private Respuesta buscar(String usuario, UUID musculo, Instant desde, Instant hasta) {
        return db.query("""
                SELECT version, recuperacion, ajuste, series_directas FROM seguimiento_recuperacion WHERE
                """ + CLAVE, (rs, fila) -> new Respuesta(rs.getLong("version"), rs.getString("recuperacion"),
                rs.getString("ajuste"), rs.getLong("series_directas")), usuario, musculo.toString(), utc(desde), utc(hasta))
                .stream().findFirst().orElse(null);
    }

    private record Contexto(UUID id, String nombre, Instant desde, Instant hasta, long seriesDirectas, Flujo flujo) {
        Seguimiento seguimiento(Respuesta respuesta) {
            String recuperacion = flujo == Flujo.PRINCIPIANTE
                    ? "¿Cómo sentiste la recuperación de este músculo después de entrenar?"
                    : "¿Cómo se recuperó este músculo entre tus sesiones del período?";
            String ajuste = flujo == Flujo.PRINCIPIANTE
                    ? "¿Quieres mantener, hacer más o hacer menos series directas la próxima vez?"
                    : "¿Quieres mantener, subir o bajar el volumen de series directas en el próximo período?";
            return new Seguimiento(id, nombre, desde, hasta, seriesDirectas, flujo, recuperacion, ajuste, respuesta);
        }
    }

    private static LocalDateTime utc(Instant instante) {
        return LocalDateTime.ofInstant(instante, ZoneOffset.UTC);
    }

    private static ApiException conflicto() {
        return new ApiException(HttpStatus.CONFLICT, "Conflicto de versión del seguimiento de recuperación");
    }
}
