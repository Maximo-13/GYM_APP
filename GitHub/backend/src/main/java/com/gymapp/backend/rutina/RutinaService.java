package com.gymapp.backend.rutina;

import java.util.*;

import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.gymapp.backend.comun.ApiException;
import com.gymapp.backend.rutina.RutinaController.Fila;
import com.gymapp.backend.rutina.RutinaController.Plantilla;
import com.gymapp.backend.rutina.RutinaController.Rutina;

@Service
@Transactional
public class RutinaService {
    private final JdbcTemplate db;

    public RutinaService(JdbcTemplate db) {
        this.db = db;
    }

    // Serializa las escrituras de la misma cuenta, incluida la primera subida de un UUID.
    private void cuenta(String usuario, boolean escritura) {
        String sql = "SELECT id FROM usuario WHERE id=? AND deleted_at IS NULL";
        if (db.queryForList(sql + (escritura ? " FOR UPDATE" : ""), String.class, usuario).isEmpty()) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "La cuenta ya no existe");
        }
    }

    @Transactional(readOnly = true)
    public List<Rutina> listar(String usuario) {
        cuenta(usuario, false);
        return leer(usuario, null);
    }

    @Transactional(readOnly = true)
    public Rutina obtener(String usuario, UUID id) {
        cuenta(usuario, false);
        return requerida(usuario, id);
    }

    private Rutina requerida(String usuario, UUID id) {
        return leer(usuario, id).stream().findFirst()
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Rutina no encontrada"));
    }

    private List<Rutina> leer(String usuario, UUID id) {
        String sql = """
                SELECT r.id, r.version, r.deleted_at, r.nombre, r.dia_semana, r.orden,
                       f.id AS fila, f.ejercicio_id, f.series_objetivo, f.notas
                FROM rutina r LEFT JOIN rutina_ejercicio f
                  ON f.rutina_id=r.id AND f.deleted_at IS NULL AND r.deleted_at IS NULL
                WHERE r.usuario_id=?
                """ + (id == null ? "" : " AND r.id=?")
                + " ORDER BY COALESCE(r.dia_semana,8), r.orden, r.nombre, r.id, f.orden, f.id";
        Object[] args = id == null ? new Object[]{usuario} : new Object[]{usuario, id.toString()};
        return db.query(sql, rs -> {
            List<Rutina> resultado = new ArrayList<>();
            while (rs.next()) {
                UUID clave = UUID.fromString(rs.getString("id"));
                if (resultado.isEmpty() || !resultado.getLast().id().equals(clave)) {
                    resultado.add(new Rutina(clave, rs.getLong("version"), rs.getObject("deleted_at") != null,
                            rs.getString("nombre"), rs.getObject("dia_semana", Integer.class),
                            rs.getInt("orden"), new ArrayList<>()));
                }
                if (rs.getString("fila") != null) {
                    resultado.getLast().ejercicios().add(new Fila(UUID.fromString(rs.getString("fila")),
                            UUID.fromString(rs.getString("ejercicio_id")), rs.getObject("series_objetivo", Integer.class),
                            rs.getString("notas")));
                }
            }
            return resultado;
        }, args);
    }

    public Rutina guardar(String usuario, UUID id, Plantilla p) {
        cuenta(usuario, true);
        Rutina actual = leer(usuario, id).stream().findFirst().orElse(null);
        String clave = id.toString();
        if (actual == null) {
            if (p.version() != 0) throw conflicto();
        } else {
            if (actual.eliminada() || p.version() > actual.version()) throw conflicto();
            if (actual.nombre().equals(p.nombre()) && Objects.equals(actual.diaSemana(), p.diaSemana())
                    && actual.orden() == p.orden() && actual.ejercicios().equals(p.ejercicios())) return actual;
            if (p.version() != actual.version()) throw conflicto();
        }

        validarEjercicios(usuario, p.ejercicios());
        try {
            if (actual == null) {
                db.update("INSERT INTO rutina(id,usuario_id,nombre,dia_semana,orden) VALUES(?,?,?,?,?)",
                        clave, usuario, p.nombre(), p.diaSemana(), p.orden());
            } else {
                int filas = db.update("""
                        UPDATE rutina SET nombre=?, dia_semana=?, orden=?, version=version+1
                        WHERE id=? AND usuario_id=? AND version=? AND deleted_at IS NULL
                        """, p.nombre(), p.diaSemana(), p.orden(), clave, usuario, p.version());
                if (filas != 1) throw conflicto();
            }
            reemplazarFilas(clave, p.ejercicios());
        } catch (DuplicateKeyException ex) {
            // Una clave ajena nunca se reasigna, ni siquiera si la fila ya está borrada.
            throw conflicto();
        }
        return requerida(usuario, id);
    }

    private void validarEjercicios(String usuario, List<Fila> filas) {
        Set<String> visibles = new HashSet<>(db.queryForList("""
                SELECT id FROM ejercicio WHERE (usuario_id IS NULL AND deleted_at IS NULL) OR usuario_id=?
                """, String.class, usuario));
        Set<UUID> ids = new HashSet<>();
        for (Fila f : filas) {
            if (!ids.add(f.id())) throw new ApiException(HttpStatus.BAD_REQUEST, "Identificador de fila repetido");
            if (!visibles.contains(f.ejercicioId().toString())) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "Ejercicio no disponible");
            }
        }
    }

    private void reemplazarFilas(String clave, List<Fila> filas) {
        Set<String> previas = new HashSet<>(db.queryForList(
                "SELECT id FROM rutina_ejercicio WHERE rutina_id=?", String.class, clave));
        int orden = 0;
        for (Fila f : filas) {
            String id = f.id().toString();
            if (previas.remove(id)) {
                db.update("""
                        UPDATE rutina_ejercicio SET ejercicio_id=?, orden=?, series_objetivo=?, notas=?, deleted_at=NULL
                        WHERE id=? AND rutina_id=?
                        """, f.ejercicioId().toString(), orden, f.seriesObjetivo(), f.notas(), id, clave);
            } else {
                db.update("""
                        INSERT INTO rutina_ejercicio(id,rutina_id,ejercicio_id,orden,series_objetivo,notas)
                        VALUES(?,?,?,?,?,?)
                        """, id, clave, f.ejercicioId().toString(), orden, f.seriesObjetivo(), f.notas());
            }
            orden++;
        }
        for (String id : previas) {
            db.update("""
                    UPDATE rutina_ejercicio SET deleted_at=CURRENT_TIMESTAMP(3)
                    WHERE id=? AND rutina_id=? AND deleted_at IS NULL
                    """, id, clave);
        }
    }

    public Rutina eliminar(String usuario, UUID id, long version) {
        cuenta(usuario, true);
        Rutina actual = requerida(usuario, id);
        if (version < 1 || version > actual.version()) throw conflicto();
        if (actual.eliminada()) return actual;
        int filas = db.update("""
                UPDATE rutina SET deleted_at=CURRENT_TIMESTAMP(3), version=version+1
                WHERE id=? AND usuario_id=? AND version=? AND deleted_at IS NULL
                """, id.toString(), usuario, version);
        if (filas != 1) throw conflicto();
        db.update("UPDATE rutina_ejercicio SET deleted_at=CURRENT_TIMESTAMP(3) WHERE rutina_id=? AND deleted_at IS NULL",
                id.toString());
        return requerida(usuario, id);
    }

    private ApiException conflicto() {
        return new ApiException(HttpStatus.CONFLICT, "Conflicto de versión o identificador. Revisa la rutina actual.");
    }
}
