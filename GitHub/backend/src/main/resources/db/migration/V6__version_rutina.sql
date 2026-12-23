-- La lista de ejercicios y su cabecera comparten una versión.
ALTER TABLE rutina ADD COLUMN version BIGINT NOT NULL DEFAULT 1;
