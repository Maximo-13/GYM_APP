CREATE TABLE seguimiento_recuperacion (
    usuario_id             CHAR(36)    NOT NULL,
    musculo_id             CHAR(36)    NOT NULL,
    desde                  DATETIME(3) NOT NULL,
    hasta                  DATETIME(3) NOT NULL,
    version                BIGINT     NOT NULL DEFAULT 1,
    recuperacion           ENUM('BUENA','REGULAR','MALA','NO_SE') NOT NULL,
    ajuste                 ENUM('MANTENER','SUBIR','BAJAR','NO_SE') NOT NULL,
    series_directas        BIGINT     NOT NULL,
    PRIMARY KEY (usuario_id, musculo_id, desde, hasta),
    CONSTRAINT fk_recuperacion_usuario FOREIGN KEY (usuario_id) REFERENCES usuario(id),
    CONSTRAINT fk_recuperacion_musculo FOREIGN KEY (musculo_id) REFERENCES musculo(id),
    CONSTRAINT ck_recuperacion_periodo CHECK (desde < hasta)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
