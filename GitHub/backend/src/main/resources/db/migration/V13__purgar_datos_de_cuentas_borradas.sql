-- Las versiones anteriores bloqueaban el acceso, pero dejaban los registros de entrenamiento.
-- Se conserva la fila anonimizada para reservar el UUID y rechazar sus tokens antiguos.
DELETE v FROM valor_columna v
JOIN serie sr ON sr.id = v.serie_id
JOIN sesion_ejercicio se ON se.id = sr.sesion_ejercicio_id
JOIN sesion s ON s.id = se.sesion_id
JOIN usuario u ON u.id = s.usuario_id WHERE u.deleted_at IS NOT NULL;

DELETE sr FROM serie sr
JOIN sesion_ejercicio se ON se.id = sr.sesion_ejercicio_id
JOIN sesion s ON s.id = se.sesion_id
JOIN usuario u ON u.id = s.usuario_id WHERE u.deleted_at IS NOT NULL;

DELETE se FROM sesion_ejercicio se JOIN sesion s ON s.id = se.sesion_id
JOIN usuario u ON u.id = s.usuario_id WHERE u.deleted_at IS NOT NULL;

DELETE s FROM sesion s JOIN usuario u ON u.id = s.usuario_id WHERE u.deleted_at IS NOT NULL;

DELETE re FROM rutina_ejercicio re JOIN rutina r ON r.id = re.rutina_id
JOIN usuario u ON u.id = r.usuario_id WHERE u.deleted_at IS NOT NULL;

DELETE r FROM rutina r JOIN usuario u ON u.id = r.usuario_id WHERE u.deleted_at IS NOT NULL;
DELETE c FROM columna_personalizada c JOIN usuario u ON u.id = c.usuario_id WHERE u.deleted_at IS NOT NULL;
DELETE i FROM ejercicio_intro_vista i JOIN usuario u ON u.id = i.usuario_id WHERE u.deleted_at IS NOT NULL;

DELETE em FROM ejercicio_musculo em JOIN ejercicio e ON e.id = em.ejercicio_id
JOIN usuario u ON u.id = e.usuario_id WHERE u.deleted_at IS NOT NULL;

DELETE e FROM ejercicio e JOIN usuario u ON u.id = e.usuario_id WHERE u.deleted_at IS NOT NULL;
DELETE d FROM registro_diario d JOIN usuario u ON u.id = d.usuario_id WHERE u.deleted_at IS NOT NULL;
DELETE r FROM seguimiento_recuperacion r JOIN usuario u ON u.id = r.usuario_id WHERE u.deleted_at IS NOT NULL;
DELETE i FROM importacion_entrenamiento i JOIN usuario u ON u.id = i.usuario_id WHERE u.deleted_at IS NOT NULL;

UPDATE usuario SET nivel = 'PRINCIPIANTE', idioma = 'es' WHERE deleted_at IS NOT NULL;
