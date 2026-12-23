ALTER TABLE sesion DROP INDEX idx_sesion_usuario_inicio,
    ADD INDEX idx_sesion_usuario_inicio_id (usuario_id, inicio DESC, id ASC);
