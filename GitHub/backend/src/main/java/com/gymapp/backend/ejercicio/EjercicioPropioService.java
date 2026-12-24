package com.gymapp.backend.ejercicio;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

import com.gymapp.backend.comun.ApiException;
import com.gymapp.backend.ejercicio.EjercicioPropioController.Ejercicio;
import com.gymapp.backend.ejercicio.EjercicioPropioController.Ficha;
import com.gymapp.backend.ejercicio.EjercicioPropioController.Solicitud;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
public class EjercicioPropioService {
    private static final String DE_LA_CUENTA = """
            SELECT id, version, deleted_at, nombre, musculo_id, patron_articular_id, enfasis, equipo, notas
            FROM ejercicio WHERE usuario_id=?
            """;

    private final JdbcTemplate db;

    public EjercicioPropioService(JdbcTemplate db) {
        this.db = db;
    }

    @Transactional(readOnly = true)
    public List<Ejercicio> listar(String usuario) {
        cuenta(usuario, false);
        return db.query(DE_LA_CUENTA + " ORDER BY id", this::mapear, usuario);
    }

    @Transactional(readOnly = true)
    public Ejercicio obtener(String usuario, UUID id) {
        cuenta(usuario, false);
        return requerido(usuario, id);
    }

    public Ejercicio guardar(String usuario, UUID id, Solicitud solicitud) {
        cuenta(usuario, true);
        Ejercicio actual = buscar(usuario, id);
        long version = solicitud.version();
        Ficha ficha = solicitud.ficha();
        if (actual == null) {
            if (version != 0) throw conflicto();
        } else {
            if (actual.eliminado() || version > actual.version()) throw conflicto();
            if (actual.ficha().equals(ficha)) return actual;
            if (version != actual.version()) throw conflicto();
        }

        validarCatalogo(ficha);
        String clave = id.toString();
        try {
            if (actual == null) {
                db.update("""
                        INSERT INTO ejercicio(id, usuario_id, nombre, musculo_id, patron_articular_id, enfasis, equipo, notas)
                        VALUES(?,?,?,?,?,?,?,?)
                        """, clave, usuario, ficha.nombre(), texto(ficha.musculoId()), texto(ficha.patronArticularId()),
                        ficha.enfasis(), ficha.equipo(), ficha.notas());
            } else {
                int filas = db.update("""
                        UPDATE ejercicio SET nombre=?, musculo_id=?, patron_articular_id=?, enfasis=?, equipo=?, notas=?,
                            version=version+1 WHERE id=? AND usuario_id=? AND version=? AND deleted_at IS NULL
                        """, ficha.nombre(), texto(ficha.musculoId()), texto(ficha.patronArticularId()), ficha.enfasis(),
                        ficha.equipo(), ficha.notas(), clave, usuario, version);
                if (filas != 1) throw conflicto();
            }
        } catch (DuplicateKeyException error) {
            throw conflicto();
        }
        guardarMusculoPrincipal(clave, actual == null ? null : actual.ficha().musculoId(), ficha.musculoId());
        return requerido(usuario, id);
    }

    public Ejercicio eliminar(String usuario, UUID id, long version) {
        cuenta(usuario, true);
        Ejercicio actual = requerido(usuario, id);
        if (version < 1 || version > actual.version()) throw conflicto();
        if (actual.eliminado()) return actual;
        int filas = db.update("""
                UPDATE ejercicio SET deleted_at=CURRENT_TIMESTAMP(3), version=version+1
                WHERE id=? AND usuario_id=? AND version=? AND deleted_at IS NULL
                """, id.toString(), usuario, version);
        if (filas != 1) throw conflicto();
        return requerido(usuario, id);
    }

    private void cuenta(String usuario, boolean bloquear) {
        String sql = "SELECT id FROM usuario WHERE id=? AND deleted_at IS NULL";
        if (db.queryForList(sql + (bloquear ? " FOR UPDATE" : ""), String.class, usuario).isEmpty()) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "La cuenta ya no existe");
        }
    }

    private Ejercicio requerido(String usuario, UUID id) {
        Ejercicio ejercicio = buscar(usuario, id);
        if (ejercicio == null) throw new ApiException(HttpStatus.NOT_FOUND, "Ejercicio propio no encontrado");
        return ejercicio;
    }

    private Ejercicio buscar(String usuario, UUID id) {
        return db.query(DE_LA_CUENTA + " AND id=?", this::mapear, usuario, id.toString())
                .stream().findFirst().orElse(null);
    }

    private Ejercicio mapear(ResultSet rs, int fila) throws SQLException {
        var ficha = new Ficha(rs.getString("nombre"), uuid(rs.getString("musculo_id")),
                uuid(rs.getString("patron_articular_id")), rs.getString("enfasis"),
                rs.getString("equipo"), rs.getString("notas"));
        return new Ejercicio(uuid(rs.getString("id")), rs.getLong("version"), rs.getObject("deleted_at") != null, ficha);
    }

    private void validarCatalogo(Ficha ficha) {
        if (ficha.musculoId() != null && db.queryForList("SELECT id FROM musculo WHERE id=?",
                String.class, texto(ficha.musculoId())).isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Músculo no disponible");
        }
        if (ficha.patronArticularId() != null && db.queryForList("SELECT id FROM patron_articular WHERE id=?",
                String.class, texto(ficha.patronArticularId())).isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Patrón articular no disponible");
        }
    }

    private void guardarMusculoPrincipal(String id, UUID anterior, UUID nuevo) {
        if (Objects.equals(anterior, nuevo)) return;
        if (anterior != null) {
            db.update("DELETE FROM ejercicio_musculo WHERE ejercicio_id=? AND musculo_id=?", id, anterior.toString());
        }
        if (nuevo != null) {
            db.update("""
                    INSERT INTO ejercicio_musculo(ejercicio_id, musculo_id, factor) VALUES(?,?,1.00)
                    ON DUPLICATE KEY UPDATE factor=1.00
                    """, id, nuevo.toString());
        }
    }

    private static UUID uuid(String id) { return id == null ? null : UUID.fromString(id); }

    private static String texto(UUID id) { return id == null ? null : id.toString(); }

    private ApiException conflicto() {
        return new ApiException(HttpStatus.CONFLICT, "Conflicto de versión o identificador de ejercicio propio");
    }
}
