package com.gymapp.backend.sesion;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeParseException;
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
        return listar(usuario, false);
    }

    @Transactional(readOnly = true)
    public List<Sesion> listarActivas(String usuario) {
        return listar(usuario, true);
    }

    private List<Sesion> listar(String usuario, boolean soloActivas) {
        cuenta(usuario, false);
        String filtro = soloActivas ? " AND deleted_at IS NULL" : "";
        return db.queryForList("SELECT id FROM sesion WHERE usuario_id=?" + filtro + " ORDER BY inicio DESC,id",
                String.class, usuario).stream().map(id -> leer(usuario, UUID.fromString(id))).toList();
    }

    @Transactional(readOnly = true)
    public Pagina paginar(String usuario, int limite, String cursor) {
        cuenta(usuario, false);
        if (limite < 1 || limite > 100) throw invalido("El límite debe estar entre 1 y 100");

        String filtro = "";
        List<Object> parametros = new ArrayList<>();
        parametros.add(usuario);
        if (cursor != null) {
            var posicion = Posicion.leer(cursor);
            LocalDateTime inicio = fecha(posicion.inicio());
            filtro = " AND (inicio < ? OR (inicio = ? AND id > ?))";
            Collections.addAll(parametros, inicio, inicio, texto(posicion.id()));
        }
        parametros.add(limite + 1);
        var cabeceras = db.query("SELECT * FROM sesion WHERE usuario_id=?" + filtro
                + " ORDER BY inicio DESC, id ASC LIMIT ?", this::cabecera, parametros.toArray());
        boolean hayMas = cabeceras.size() > limite;
        List<Sesion> sesiones = cabeceras.subList(0, Math.min(cabeceras.size(), limite));
        cargarFilas(usuario, sesiones);
        Sesion ultima = hayMas ? sesiones.getLast() : null;
        return new Pagina(sesiones, ultima == null ? null : ultima.datos().inicio() + "," + ultima.id());
    }

    private record Posicion(Instant inicio, UUID id) {
        private static final Instant INICIO_MINIMO = Instant.parse("1000-01-01T00:00:00Z");
        private static final Instant LIMITE_SUPERIOR = Instant.parse("+10000-01-01T00:00:00Z");

        static Posicion leer(String cursor) {
            try {
                String[] partes = cursor.split(",", -1);
                if (partes.length == 2) {
                    Instant inicio = Instant.parse(partes[0]);
                    UUID id = UUID.fromString(partes[1]);
                    if (cursor.equals(inicio + "," + id) && inicio.getNano() % 1_000_000 == 0
                            && !inicio.isBefore(INICIO_MINIMO) && inicio.isBefore(LIMITE_SUPERIOR)) {
                        return new Posicion(inicio, id);
                    }
                }
            } catch (DateTimeParseException | IllegalArgumentException error) {
                // El cursor tiene el mismo formato que devuelve la API.
            }
            throw new ApiException(HttpStatus.BAD_REQUEST, "Cursor de sesiones inválido");
        }
    }

    @Transactional(readOnly=true)
    public Sesion obtener(String usuario, UUID id) {
        cuenta(usuario, false);
        return leer(usuario, id);
    }

    private Sesion leer(String usuario, UUID id) {
        var cabeceras = db.query("SELECT * FROM sesion WHERE id=? AND usuario_id=?", this::cabecera,
                id.toString(), usuario);
        if (cabeceras.isEmpty()) throw new ApiException(HttpStatus.NOT_FOUND, "Sesión no encontrada");
        cargarFilas(usuario, cabeceras);
        return cabeceras.getFirst();
    }

    private Sesion cabecera(ResultSet rs, int fila) throws SQLException {
        String rutina = rs.getString("rutina_id");
        LocalDateTime fin = rs.getObject("fin", LocalDateTime.class);
        var datos = new Datos(rs.getLong("version"), rutina == null ? null : UUID.fromString(rutina),
                rs.getObject("inicio", LocalDateTime.class).toInstant(ZoneOffset.UTC),
                fin == null ? null : fin.toInstant(ZoneOffset.UTC),
                rs.getObject("energia", Integer.class), rs.getObject("estres", Integer.class),
                rs.getObject("alimentacion", Integer.class), rs.getString("notas"), new ArrayList<>());
        return new Sesion(UUID.fromString(rs.getString("id")), rs.getObject("deleted_at") != null, datos);
    }

    private void cargarFilas(String usuario, List<Sesion> sesiones) {
        Map<String, Sesion> activas = new HashMap<>();
        for (Sesion sesion : sesiones) {
            if (!sesion.eliminada()) activas.put(texto(sesion.id()), sesion);
        }
        if (activas.isEmpty()) return;

        String sql = """
                SELECT e.sesion_id, e.id AS fila_id, e.ejercicio_id, e.notas AS fila_notas,
                       s.id AS serie_id, s.numero, s.peso_kg, s.repeticiones, s.rir, s.completada, s.notas,
                       v.columna_id, v.valor_numero, v.valor_texto
                FROM sesion_ejercicio e
                LEFT JOIN serie s ON s.sesion_ejercicio_id=e.id AND s.deleted_at IS NULL
                LEFT JOIN valor_columna v ON v.serie_id=s.id AND EXISTS (
                    SELECT 1 FROM columna_personalizada c WHERE c.id=v.columna_id AND c.usuario_id=?
                )
                WHERE e.deleted_at IS NULL AND e.sesion_id IN (%s)
                ORDER BY e.sesion_id, e.orden, e.id, s.numero, s.id, v.columna_id
                """.formatted(String.join(",", Collections.nCopies(activas.size(), "?")));
        List<String> parametros = new ArrayList<>();
        parametros.add(usuario);
        parametros.addAll(activas.keySet());
        db.query(sql, rs -> {
            Ejercicio ejercicio = null;
            Serie serie = null;
            while (rs.next()) {
                UUID fila = UUID.fromString(rs.getString("fila_id"));
                if (ejercicio == null || !ejercicio.id().equals(fila)) {
                    ejercicio = new Ejercicio(fila, UUID.fromString(rs.getString("ejercicio_id")),
                            rs.getString("fila_notas"), new ArrayList<>());
                    activas.get(rs.getString("sesion_id")).datos().ejercicios().add(ejercicio);
                }
                String serieId = rs.getString("serie_id");
                if (serieId == null) continue;
                UUID clave = UUID.fromString(serieId);
                if (serie == null || !serie.id().equals(clave)) {
                    serie = new Serie(clave, rs.getInt("numero"),
                            rs.getBigDecimal("peso_kg"), rs.getObject("repeticiones", Integer.class),
                            rs.getObject("rir", Integer.class), rs.getBoolean("completada"), rs.getString("notas"),
                            new ArrayList<>());
                    ejercicio.series().add(serie);
                }
                String columnaId = rs.getString("columna_id");
                if (columnaId != null) {
                    serie.valoresColumnas().add(new ValorColumna(UUID.fromString(columnaId),
                            rs.getBigDecimal("valor_numero"), rs.getString("valor_texto")));
                }
            }
            return null;
        }, parametros.toArray());
    }

    public Sesion guardar(String usuario, UUID id, Datos datos) {
        cuenta(usuario, true);
        validar(usuario, datos);
        var propias = db.queryForList("SELECT id FROM sesion WHERE id=? AND usuario_id=?", String.class, id.toString(), usuario);
        Sesion actual = propias.isEmpty() ? null : leer(usuario, id);
        if (actual == null && datos.version() != 0) throw conflicto();
        if (actual != null) {
            if (actual.eliminada() || datos.version() > actual.datos().version()) throw conflicto();
            if (mismoContenido(actual.datos(), datos)) return actual;
            if (!datos.version().equals(actual.datos().version())) throw conflicto();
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

    private boolean mismoContenido(Datos actual, Datos solicitud) {
        Set<UUID> sinValores = new HashSet<>();
        List<Ejercicio> normalizados = solicitud.ejercicios().stream().map(ejercicio ->
                ejercicio.conSeries(ejercicio.series().stream().map(serie -> {
                    if (serie.valoresColumnas() == null) sinValores.add(serie.id());
                    return serie.ordenarValores();
                }).toList())).toList();
        List<Ejercicio> previos = actual.ejercicios().stream().map(ejercicio ->
                ejercicio.conSeries(ejercicio.series().stream().map(serie ->
                        sinValores.contains(serie.id()) ? serie.conValores(null) : serie).toList())).toList();
        return actual.conEjercicios(solicitud.version(), previos)
                .equals(solicitud.conEjercicios(solicitud.version(), normalizados));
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
        Map<String, String> tipos = null;
        for (Ejercicio ejercicio : datos.ejercicios()) {
            if (!ejercicios.add(ejercicio.id()) || !disponibles.contains(texto(ejercicio.ejercicioId()))) {
                throw invalido("Ejercicio repetido o no disponible");
            }
            int numero = 1;
            for (Serie serie : ejercicio.series()) {
                if (!series.add(serie.id()) || serie.numero() != numero++) {
                    throw invalido("Series repetidas o numeración no consecutiva desde 1");
                }
                if (serie.valoresColumnas() != null && !serie.valoresColumnas().isEmpty()) {
                    if (tipos == null) tipos = tiposColumnas(usuario);
                    validarValores(serie.valoresColumnas(), tipos);
                }
            }
        }
    }

    private Map<String, String> tiposColumnas(String usuario) {
        return db.query("SELECT id, tipo FROM columna_personalizada WHERE usuario_id=?", rs -> {
            Map<String, String> tipos = new HashMap<>();
            while (rs.next()) tipos.put(rs.getString("id"), rs.getString("tipo"));
            return tipos;
        }, usuario);
    }

    private void validarValores(List<ValorColumna> valores, Map<String, String> tipos) {
        Set<UUID> columnas = new HashSet<>();
        for (ValorColumna valor : valores) {
            String tipo = tipos.get(texto(valor.columnaId()));
            if (tipo == null || !columnas.add(valor.columnaId())) {
                throw invalido("Columna repetida o no disponible");
            }
            boolean valido = switch (tipo) {
                case "NUMERO" -> valor.valorNumero() != null && valor.valorTexto() == null;
                case "TEXTO" -> valor.valorTexto() != null && valor.valorNumero() == null;
                default -> false;
            };
            if (!valido) throw invalido("El valor no coincide con el tipo de la columna");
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
            if (serie.valoresColumnas() != null) reemplazarValores(id, serie.valoresColumnas());
        }
        for (String id : previas) db.update("UPDATE serie SET deleted_at=CURRENT_TIMESTAMP(3) WHERE id=? AND sesion_ejercicio_id=? AND deleted_at IS NULL", id, ejercicio);
    }

    private void reemplazarValores(String serie, List<ValorColumna> valores) {
        db.update("DELETE FROM valor_columna WHERE serie_id=?", serie);
        if (valores.isEmpty()) return;
        db.batchUpdate("INSERT INTO valor_columna(serie_id,columna_id,valor_numero,valor_texto) VALUES(?,?,?,?)",
                valores.stream().map(valor -> new Object[]{serie, texto(valor.columnaId()),
                        valor.valorNumero(), valor.valorTexto()}).toList());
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
    private LocalDateTime fecha(Instant valor) {
        return valor == null ? null : LocalDateTime.ofInstant(valor, ZoneOffset.UTC);
    }
    private ApiException conflicto() { return new ApiException(HttpStatus.CONFLICT, "Conflicto de versión o identificador de sesión"); }
    private ApiException invalido(String mensaje) { return new ApiException(HttpStatus.BAD_REQUEST, mensaje); }
}
