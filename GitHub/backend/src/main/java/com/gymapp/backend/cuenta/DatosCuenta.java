package com.gymapp.backend.cuenta;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
class DatosCuenta {
    private final JdbcClient db;

    DatosCuenta(JdbcClient db) {
        this.db = db;
    }

    /** Se ejecuta en la transacción que bloquea la fila de la cuenta, de hijos a padres. */
    void eliminar(String usuario) {
        eliminar("""
                DELETE v FROM valor_columna v
                JOIN serie sr ON sr.id = v.serie_id
                JOIN sesion_ejercicio se ON se.id = sr.sesion_ejercicio_id
                JOIN sesion s ON s.id = se.sesion_id
                WHERE s.usuario_id = :usuario
                """, usuario);
        eliminar("""
                DELETE sr FROM serie sr
                JOIN sesion_ejercicio se ON se.id = sr.sesion_ejercicio_id
                JOIN sesion s ON s.id = se.sesion_id
                WHERE s.usuario_id = :usuario
                """, usuario);
        eliminar("""
                DELETE se FROM sesion_ejercicio se JOIN sesion s ON s.id = se.sesion_id
                WHERE s.usuario_id = :usuario
                """, usuario);
        eliminar("DELETE FROM sesion WHERE usuario_id = :usuario", usuario);
        eliminar("""
                DELETE re FROM rutina_ejercicio re JOIN rutina r ON r.id = re.rutina_id
                WHERE r.usuario_id = :usuario
                """, usuario);
        eliminar("DELETE FROM rutina WHERE usuario_id = :usuario", usuario);
        eliminar("DELETE FROM columna_personalizada WHERE usuario_id = :usuario", usuario);
        eliminar("DELETE FROM ejercicio_intro_vista WHERE usuario_id = :usuario", usuario);
        eliminar("""
                DELETE em FROM ejercicio_musculo em JOIN ejercicio e ON e.id = em.ejercicio_id
                WHERE e.usuario_id = :usuario
                """, usuario);
        eliminar("DELETE FROM ejercicio WHERE usuario_id = :usuario", usuario);
        eliminar("DELETE FROM registro_diario WHERE usuario_id = :usuario", usuario);
        eliminar("DELETE FROM seguimiento_recuperacion WHERE usuario_id = :usuario", usuario);
        eliminar("DELETE FROM importacion_entrenamiento WHERE usuario_id = :usuario", usuario);
    }

    private void eliminar(String sql, String usuario) {
        db.sql(sql).param("usuario", usuario).update();
    }
}
