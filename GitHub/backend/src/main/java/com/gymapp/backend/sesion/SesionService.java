package com.gymapp.backend.sesion;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.*;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import com.gymapp.backend.comun.ApiException;
import com.gymapp.backend.sesion.SesionController.*;

@Service
@Transactional
public class SesionService {
    private final JdbcTemplate db;
    public SesionService(JdbcTemplate db) { this.db = db; }

    private void cuenta(String usuario, boolean bloquear) {
        if (db.queryForList("SELECT id FROM usuario WHERE id=? AND deleted_at IS NULL"
                + (bloquear ? " FOR UPDATE" : ""), String.class, usuario).isEmpty()) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "La cuenta ya no existe");
        }
    }

    @Transactional(readOnly=true)
    public List<Sesion> listar(String usuario) {
        cuenta(usuario, false);
        return db.queryForList("SELECT id FROM sesion WHERE usuario_id=? ORDER BY inicio DESC,id",
                String.class, usuario).stream().map(id -> leer(usuario, UUID.fromString(id))).toList();
    }

    @Transactional(readOnly=true)
    public Sesion obtener(String usuario, UUID id) {
        cuenta(usuario, false);
        return leer(usuario, id);
    }

    private Sesion leer(String usuario, UUID id) {
        var cabeceras = db.query("SELECT * FROM sesion WHERE id=? AND usuario_id=?", (rs, fila) -> {
            String rutina = rs.getString("rutina_id");
            var datos = new Datos(rs.getLong("version"), rutina == null ? null : UUID.fromString(rutina),
                    rs.getTimestamp("inicio").toLocalDateTime().toInstant(java.time.ZoneOffset.UTC),
                    rs.getTimestamp("fin") == null ? null : rs.getTimestamp("fin").toLocalDateTime().toInstant(java.time.ZoneOffset.UTC),
                    rs.getObject("energia", Integer.class), rs.getObject("estres", Integer.class),
                    rs.getObject("alimentacion", Integer.class), rs.getString("notas"), new ArrayList<>());
            return new Sesion(id, rs.getObject("deleted_at") != null, datos);
        }, id.toString(), usuario);
        if (cabeceras.isEmpty()) throw new ApiException(HttpStatus.NOT_FOUND, "Sesión no encontrada");
        Sesion sesion = cabeceras.getFirst();
        if (sesion.eliminada()) return sesion;
        var ejercicios = db.query("SELECT * FROM sesion_ejercicio WHERE sesion_id=? AND deleted_at IS NULL ORDER BY orden,id",
                (rs, fila) -> new Ejercicio(UUID.fromString(rs.getString("id")),
                        UUID.fromString(rs.getString("ejercicio_id")), rs.getString("notas"), new ArrayList<>()), id.toString());
        for (Ejercicio ejercicio : ejercicios) {
            ejercicio.series().addAll(db.query(
                    "SELECT * FROM serie WHERE sesion_ejercicio_id=? AND deleted_at IS NULL ORDER BY numero,id",
                    (rs, fila) -> new Serie(UUID.fromString(rs.getString("id")), rs.getInt("numero"),
                            rs.getBigDecimal("peso_kg"), rs.getObject("repeticiones", Integer.class),
                            rs.getObject("rir", Integer.class), rs.getBoolean("completada"), rs.getString("notas")),
                    ejercicio.id().toString()));
        }
        sesion.datos().ejercicios().addAll(ejercicios);
        return sesion;
    }

    public Sesion guardar(String usuario, UUID id, Datos datos) {
        cuenta(usuario, true);
        validar(usuario, datos);
        var propias = db.queryForList("SELECT id FROM sesion WHERE id=? AND usuario_id=?", String.class, id.toString(), usuario);
        Sesion actual = propias.isEmpty() ? null : leer(usuario, id);
        if (actual == null && datos.version() != 0) throw conflicto();
        if (actual != null) {
            if (actual.eliminada() || datos.version() > actual.datos().version()) throw conflicto();
            Datos d = actual.datos();
            Datos mismoContenido = new Datos(datos.version(), d.rutinaId(), d.inicio(), d.fin(),
                    d.energia(), d.estres(), d.alimentacion(), d.notas(), d.ejercicios());
            if (mismoContenido.equals(datos)) return actual;
            if (!datos.version().equals(d.version())) throw conflicto();
        }
        try {
            if (actual == null) {
                db.update("INSERT INTO sesion(id,usuario_id,rutina_id,inicio,fin,energia,estres,alimentacion,notas) VALUES(?,?,?,?,?,?,?,?,?)",
                        id.toString(), usuario, texto(datos.rutinaId()), fecha(datos.inicio()), fecha(datos.fin()),
                        datos.energia(), datos.estres(), datos.alimentacion(), datos.notas());
            } else {
                int filas = db.update("UPDATE sesion SET rutina_id=?,inicio=?,fin=?,energia=?,estres=?,alimentacion=?,notas=?,version=version+1 WHERE id=? AND usuario_id=? AND version=?",
                        texto(datos.rutinaId()), fecha(datos.inicio()), fecha(datos.fin()), datos.energia(), datos.estres(),
                        datos.alimentacion(), datos.notas(), id.toString(), usuario, datos.version());
                if (filas != 1) throw conflicto();
            }
            guardarEjercicios(id.toString(), datos.ejercicios());
        } catch (DuplicateKeyException error) { throw conflicto(); }
        return leer(usuario, id);
    }

    private void validar(String usuario, Datos datos) {
        if (datos.inicio().getNano() % 1000000 != 0 || (datos.fin() != null &&
                (datos.fin().isBefore(datos.inicio()) || datos.fin().getNano() % 1000000 != 0))) {
            throw invalido("Fechas inválidas. Usa UTC con precisión de milisegundos y fin posterior al inicio");
        }
        if (datos.rutinaId() != null && db.queryForList(
                "SELECT id FROM rutina WHERE id=? AND usuario_id=?", String.class,
                datos.rutinaId().toString(), usuario).isEmpty()) throw invalido("Rutina no disponible");
        Set<String> disponibles = new HashSet<>(db.queryForList(
                "SELECT id FROM ejercicio WHERE usuario_id IS NULL OR usuario_id=?", String.class, usuario));
        Set<UUID> ejercicios = new HashSet<>(), series = new HashSet<>();
        for (Ejercicio ejercicio : datos.ejercicios()) {
            if (!ejercicios.add(ejercicio.id()) || !disponibles.contains(texto(ejercicio.ejercicioId()))) {
                throw invalido("Ejercicio repetido o no disponible");
            }
            int numero = 1;
            for (Serie serie : ejercicio.series()) {
                if (!series.add(serie.id()) || serie.numero() != numero++) {
                    throw invalido("Series repetidas o numeración no consecutiva desde 1");
                }
            }
        }
    }

    private void guardarEjercicios(String sesion, List<Ejercicio> ejercicios) {
        Set<String> previos = new HashSet<>(db.queryForList(
                "SELECT id FROM sesion_ejercicio WHERE sesion_id=?", String.class, sesion));
        int orden = 0;
        for (Ejercicio ejercicio : ejercicios) {
            String id = texto(ejercicio.id());
            if (previos.remove(id)) {
                db.update("UPDATE sesion_ejercicio SET ejercicio_id=?,orden=?,notas=?,deleted_at=NULL WHERE id=? AND sesion_id=?",
                        texto(ejercicio.ejercicioId()), orden, ejercicio.notas(), id, sesion);
            } else {
                db.update("INSERT INTO sesion_ejercicio(id,sesion_id,ejercicio_id,orden,notas) VALUES(?,?,?,?,?)",
                        id, sesion, texto(ejercicio.ejercicioId()), orden, ejercicio.notas());
            }
            guardarSeries(id, ejercicio.series());
            orden++;
        }
        for (String id : previos) {
            db.update("UPDATE sesion_ejercicio SET deleted_at=CURRENT_TIMESTAMP(3) WHERE id=? AND sesion_id=? AND deleted_at IS NULL", id, sesion);
            db.update("UPDATE serie SET deleted_at=CURRENT_TIMESTAMP(3) WHERE sesion_ejercicio_id=? AND deleted_at IS NULL", id);
        }
    }

    private void guardarSeries(String ejercicio, List<Serie> series) {
        Set<String> previas = new HashSet<>(db.queryForList(
                "SELECT id FROM serie WHERE sesion_ejercicio_id=?", String.class, ejercicio));
        for (Serie serie : series) {
            String id = texto(serie.id());
            if (previas.remove(id)) {
                db.update("UPDATE serie SET numero=?,peso_kg=?,repeticiones=?,rir=?,completada=?,notas=?,deleted_at=NULL WHERE id=? AND sesion_ejercicio_id=?",
                        serie.numero(), serie.pesoKg(), serie.repeticiones(), serie.rir(), serie.completada(), serie.notas(), id, ejercicio);
            } else {
                db.update("INSERT INTO serie(id,sesion_ejercicio_id,numero,peso_kg,repeticiones,rir,completada,notas) VALUES(?,?,?,?,?,?,?,?)",
                        id, ejercicio, serie.numero(), serie.pesoKg(), serie.repeticiones(), serie.rir(), serie.completada(), serie.notas());
            }
        }
        for (String id : previas) db.update("UPDATE serie SET deleted_at=CURRENT_TIMESTAMP(3) WHERE id=? AND sesion_ejercicio_id=? AND deleted_at IS NULL", id, ejercicio);
    }

    public Sesion eliminar(String usuario, UUID id, long version) {
        cuenta(usuario, true);
        Sesion actual = leer(usuario, id);
        if (version < 1 || version > actual.datos().version()) throw conflicto();
        if (actual.eliminada()) return actual;
        if (version != actual.datos().version()) throw conflicto();
        db.update("UPDATE sesion SET deleted_at=CURRENT_TIMESTAMP(3),version=version+1 WHERE id=? AND usuario_id=?",
                id.toString(), usuario);
        guardarEjercicios(id.toString(), List.of());
        return leer(usuario, id);
    }

    private String texto(UUID id) { return id == null ? null : id.toString(); }
    private Timestamp fecha(Instant valor) {
        return valor == null ? null : Timestamp.valueOf(java.time.LocalDateTime.ofInstant(valor, java.time.ZoneOffset.UTC));
    }
    private ApiException conflicto() { return new ApiException(HttpStatus.CONFLICT, "Conflicto de versión o identificador de sesión"); }
    private ApiException invalido(String mensaje) { return new ApiException(HttpStatus.BAD_REQUEST, mensaje); }
}
