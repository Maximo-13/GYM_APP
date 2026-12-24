CREATE TABLE importacion_entrenamiento (
    usuario_id      CHAR(36) NOT NULL,
    id              CHAR(36) NOT NULL,
    huella          CHAR(64) CHARACTER SET ascii NOT NULL,
    created_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (usuario_id, id),
    CONSTRAINT fk_importacion_usuario FOREIGN KEY (usuario_id) REFERENCES usuario(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
