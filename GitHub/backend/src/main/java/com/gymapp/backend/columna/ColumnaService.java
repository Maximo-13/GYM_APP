package com.gymapp.backend.columna;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import java.util.UUID;

import com.gymapp.backend.columna.ColumnaController.Columna;
import com.gymapp.backend.columna.ColumnaController.Ficha;
import com.gymapp.backend.columna.ColumnaController.Solicitud;
import com.gymapp.backend.comun.ApiException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
public class ColumnaService {
    private static final String DE_LA_CUENTA = """
            SELECT id, version, deleted_at, nombre, tipo, unidad, orden
            FROM columna_personalizada WHERE usuario_id=?
            """;

    private final JdbcTemplate db;

    public ColumnaService(JdbcTemplate db) {
        this.db = db;
    }

    @Transactional(readOnly = true)
    public List<Columna> listar(String usuario) {
        cuenta(usuario, false);
        return db.query(DE_LA_CUENTA + " ORDER BY orden, id", this::mapear, usuario);
    }

    @Transactional(readOnly = true)
    public Columna obtener(String usuario, UUID id) {
        cuenta(usuario, false);
        return requerida(usuario, id);
    }

    public Columna guardar(String usuario, UUID id, Solicitud solicitud) {
        cuenta(usuario, true);
        Columna actual = buscar(usuario, id);
        long version = solicitud.version();
        Ficha ficha = solicitud.ficha();
        if (actual == null) {
            if (version != 0) throw conflicto();
            try {
                db.update("""
                        INSERT INTO columna_personalizada(id, usuario_id, nombre, tipo, unidad, orden)
                        VALUES(?,?,?,?,?,?)
                        """, id.toString(), usuario, ficha.nombre(), ficha.tipo(), ficha.unidad(), ficha.orden());
            } catch (DuplicateKeyException error) {
                throw conflicto();
            }
        } else {
            if (actual.eliminada() || version > actual.version()) throw conflicto();
            if (actual.ficha().equals(ficha)) return actual;
            if (version != actual.version()) throw conflicto();
            if (!actual.ficha().tipo().equals(ficha.tipo())) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "El tipo de una columna existente no se puede cambiar");
            }
            int filas = db.update("""
                    UPDATE columna_personalizada SET nombre=?, unidad=?, orden=?, version=version+1
                    WHERE id=? AND usuario_id=? AND version=? AND deleted_at IS NULL
                    """, ficha.nombre(), ficha.unidad(), ficha.orden(), id.toString(), usuario, version);
            if (filas != 1) throw conflicto();
        }
        return requerida(usuario, id);
    }

    public Columna eliminar(String usuario, UUID id, long version) {
        cuenta(usuario, true);
        Columna actual = requerida(usuario, id);
        if (version < 1 || version > actual.version()) throw conflicto();
        if (actual.eliminada()) return actual;
        int filas = db.update("""
                UPDATE columna_personalizada SET deleted_at=CURRENT_TIMESTAMP(3), version=version+1
                WHERE id=? AND usuario_id=? AND version=? AND deleted_at IS NULL
                """, id.toString(), usuario, version);
        if (filas != 1) throw conflicto();
        return requerida(usuario, id);
    }

    private void cuenta(String usuario, boolean bloquear) {
        String sql = "SELECT id FROM usuario WHERE id=? AND deleted_at IS NULL";
        if (db.queryForList(sql + (bloquear ? " FOR UPDATE" : ""), String.class, usuario).isEmpty()) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "La cuenta ya no existe");
        }
    }

    private Columna buscar(String usuario, UUID id) {
        return db.query(DE_LA_CUENTA + " AND id=?", this::mapear, usuario, id.toString())
                .stream().findFirst().orElse(null);
    }

    private Columna requerida(String usuario, UUID id) {
        Columna columna = buscar(usuario, id);
        if (columna == null) throw new ApiException(HttpStatus.NOT_FOUND, "Columna personalizada no encontrada");
        return columna;
    }

    private Columna mapear(ResultSet rs, int fila) throws SQLException {
        var ficha = new Ficha(rs.getString("nombre"), rs.getString("tipo"), rs.getString("unidad"), rs.getInt("orden"));
        return new Columna(UUID.fromString(rs.getString("id")), rs.getLong("version"),
                rs.getObject("deleted_at") != null, ficha);
    }

    private ApiException conflicto() {
        return new ApiException(HttpStatus.CONFLICT, "Conflicto de versión o identificador de columna personalizada");
    }
}
