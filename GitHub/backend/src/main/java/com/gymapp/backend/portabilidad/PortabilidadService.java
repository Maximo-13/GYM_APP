package com.gymapp.backend.portabilidad;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.*;

import com.gymapp.backend.columna.ColumnaController;
import com.gymapp.backend.columna.ColumnaService;
import com.gymapp.backend.comun.ApiException;
import com.gymapp.backend.ejercicio.EjercicioPropioController;
import com.gymapp.backend.ejercicio.EjercicioPropioService;
import com.gymapp.backend.portabilidad.PortabilidadController.*;
import com.gymapp.backend.rutina.RutinaController;
import com.gymapp.backend.rutina.RutinaService;
import com.gymapp.backend.sesion.SesionController;
import com.gymapp.backend.sesion.SesionController.Datos;
import com.gymapp.backend.sesion.SesionController.ValorColumna;
import com.gymapp.backend.sesion.SesionService;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;

@Service
@Transactional
public class PortabilidadService {
    private static final Instant FECHA_MINIMA = Instant.parse("1000-01-01T00:00:00Z");
    private static final Instant FECHA_MAXIMA = Instant.parse("9999-12-31T23:59:59.999Z");

    private final JdbcTemplate db;
    private final JsonMapper json;
    private final EjercicioPropioService ejercicios;
    private final ColumnaService columnas;
    private final RutinaService rutinas;
    private final SesionService sesiones;

    public PortabilidadService(JdbcTemplate db, JsonMapper json, EjercicioPropioService ejercicios,
            ColumnaService columnas, RutinaService rutinas, SesionService sesiones) {
        this.db = db;
        this.json = json;
        this.ejercicios = ejercicios;
        this.columnas = columnas;
        this.rutinas = rutinas;
        this.sesiones = sesiones;
    }

    @Transactional(readOnly = true)
    public Paquete exportar(String usuario) {
        cuentaActiva(usuario, false);
        var factores = db.query("""
                SELECT em.ejercicio_id, em.musculo_id, em.factor FROM ejercicio_musculo em
                JOIN ejercicio e ON e.id=em.ejercicio_id WHERE e.usuario_id=? ORDER BY em.musculo_id
                """, rs -> {
            Map<UUID, List<Factor>> resultado = new HashMap<>();
            while (rs.next()) {
                UUID id = UUID.fromString(rs.getString("ejercicio_id"));
                var factor = new Factor(UUID.fromString(rs.getString("musculo_id")), rs.getBigDecimal("factor"));
                resultado.computeIfAbsent(id, clave -> new ArrayList<>()).add(factor);
            }
            return resultado;
        }, usuario);
        return new Paquete(1,
                ejercicios.listar(usuario).stream().map(e -> new EjercicioPropio(e.id(), e.eliminado(), e.ficha(),
                        factores.getOrDefault(e.id(), List.of()))).toList(),
                columnas.listar(usuario).stream().map(c -> new Columna(c.id(), c.eliminada(), c.ficha())).toList(),
                rutinas.listar(usuario).stream().map(r -> new Rutina(r.id(), r.eliminada(), r.nombre(), r.diaSemana(),
                        r.orden(), r.ejercicios())).toList(),
                sesiones.listarActivas(usuario).stream().map(s -> new Entrenamiento(s.id(),
                        datosNuevos(s.datos(), s.datos().rutinaId(), s.datos().ejercicios()))).toList());
    }

    public Resultado importar(String usuario, UUID importacion, Paquete paquete) {
        cuentaActiva(usuario, true);
        String huella = huella(paquete);
        var previa = db.queryForList("SELECT huella FROM importacion_entrenamiento WHERE usuario_id=? AND id=?",
                String.class, usuario, importacion.toString()).stream().findFirst();
        if (previa.isPresent()) {
            if (!previa.get().equals(huella)) {
                throw new ApiException(HttpStatus.CONFLICT, "El identificador de importación ya se usó con otro archivo");
            }
            return resumen(importacion, paquete, true);
        }

        var catalogo = new HashSet<>(db.queryForList("SELECT id FROM ejercicio WHERE usuario_id IS NULL", String.class));
        var musculos = new HashSet<>(db.queryForList("SELECT id FROM musculo", String.class));
        Map<UUID, UUID> ejerciciosNuevos = new HashMap<>(), columnasNuevas = new HashMap<>(), rutinasNuevas = new HashMap<>();
        for (EjercicioPropio ejercicio : paquete.ejerciciosPropios()) {
            if (catalogo.contains(ejercicio.id().toString())) throw invalido("Ejercicio propio con identificador del catálogo");
            UUID id = reservar(ejerciciosNuevos, ejercicio.id());
            var guardado = ejercicios.guardar(usuario, id, new EjercicioPropioController.Solicitud(0L, ejercicio.ficha()));
            copiarFactores(id, ejercicio.factores(), musculos);
            if (ejercicio.eliminado()) ejercicios.eliminar(usuario, id, guardado.version());
        }
        for (Columna columna : paquete.columnas()) {
            UUID id = reservar(columnasNuevas, columna.id());
            var guardada = columnas.guardar(usuario, id, new ColumnaController.Solicitud(0L, columna.ficha()));
            if (columna.eliminada()) columnas.eliminar(usuario, id, guardada.version());
        }
        Set<UUID> filasRutina = new HashSet<>();
        for (Rutina rutina : paquete.rutinas()) {
            UUID id = reservar(rutinasNuevas, rutina.id());
            importarRutina(usuario, rutina, id, catalogo, ejerciciosNuevos, filasRutina);
        }
        Set<UUID> idsSesiones = new HashSet<>(), filasSesion = new HashSet<>(), idsSeries = new HashSet<>();
        for (Entrenamiento sesion : paquete.sesiones()) {
            UUID id = renovar(idsSesiones, sesion.id());
            Datos datos = sesion.datos();
            validarFecha(datos.inicio());
            if (datos.fin() != null) validarFecha(datos.fin());
            if (datos.version() != 0) throw invalido("La versión de una sesión en el archivo debe ser 0");
            UUID rutina = datos.rutinaId() == null ? null : referencia(rutinasNuevas, datos.rutinaId(), "rutina");
            var filas = datos.ejercicios().stream().map(e -> new SesionController.Ejercicio(renovar(filasSesion, e.id()),
                    ejercicio(e.ejercicioId(), catalogo, ejerciciosNuevos), e.notas(), e.series().stream()
                    .map(s -> copiarSerie(s, columnasNuevas, idsSeries)).toList())).toList();
            sesiones.guardar(usuario, id, datosNuevos(datos, rutina, filas));
        }
        db.update("INSERT INTO importacion_entrenamiento(usuario_id,id,huella) VALUES(?,?,?)", usuario, importacion.toString(), huella);
        return resumen(importacion, paquete, false);
    }

    private void copiarFactores(UUID id, List<Factor> factores, Set<String> musculos) {
        Set<UUID> incluidos = new HashSet<>();
        for (Factor factor : factores) {
            if (!musculos.contains(factor.musculoId().toString()) || !incluidos.add(factor.musculoId())) {
                throw invalido("Factor con músculo desconocido o repetido");
            }
        }
        db.update("DELETE FROM ejercicio_musculo WHERE ejercicio_id=?", id.toString());
        if (!factores.isEmpty()) {
            db.batchUpdate("INSERT INTO ejercicio_musculo(ejercicio_id,musculo_id,factor) VALUES(?,?,?)",
                    factores.stream().map(f -> new Object[]{id.toString(), f.musculoId().toString(), f.factor()}).toList());
        }
    }

    private void importarRutina(String usuario, Rutina rutina, UUID id, Set<String> catalogo,
            Map<UUID, UUID> ejerciciosNuevos, Set<UUID> filasRutina) {
        if (rutina.eliminada()) {
            if (!rutina.ejercicios().isEmpty()) throw invalido("Una rutina archivada debe tener la lista de ejercicios vacía");
            // Las sesiones históricas conservan el vínculo aunque la plantilla archivada ya no tenga filas activas.
            db.update("""
                    INSERT INTO rutina(id,usuario_id,nombre,dia_semana,orden,deleted_at) VALUES(?,?,?,?,?,CURRENT_TIMESTAMP(3))
                    """, id.toString(), usuario, rutina.nombre(), rutina.diaSemana(), rutina.orden());
            return;
        }
        if (rutina.ejercicios().isEmpty()) throw invalido("Una rutina activa necesita al menos un ejercicio");
        var filas = rutina.ejercicios().stream().map(fila -> new RutinaController.Fila(renovar(filasRutina, fila.id()),
                ejercicio(fila.ejercicioId(), catalogo, ejerciciosNuevos), fila.seriesObjetivo(), fila.notas())).toList();
        rutinas.guardar(usuario, id, new RutinaController.Plantilla(0L, rutina.nombre(), rutina.diaSemana(), rutina.orden(), filas));
    }

    private SesionController.Serie copiarSerie(SesionController.Serie serie, Map<UUID, UUID> columnasNuevas, Set<UUID> idsSeries) {
        var valores = serie.valoresColumnas() == null ? List.<ValorColumna>of() : serie.valoresColumnas().stream()
                .map(v -> new ValorColumna(referencia(columnasNuevas, v.columnaId(), "columna"), v.valorNumero(), v.valorTexto())).toList();
        return new SesionController.Serie(renovar(idsSeries, serie.id()), serie.numero(), serie.pesoKg(), serie.repeticiones(),
                serie.rir(), serie.completada(), serie.notas(), valores);
    }

    private static Datos datosNuevos(Datos datos, UUID rutina, List<SesionController.Ejercicio> filas) {
        return new Datos(0L, rutina, datos.inicio(), datos.fin(), datos.energia(), datos.estres(),
                datos.alimentacion(), datos.notas(), filas);
    }

    private static UUID reservar(Map<UUID, UUID> nuevos, UUID origen) {
        UUID id = UUID.randomUUID();
        if (nuevos.putIfAbsent(origen, id) != null) throw invalido("Identificador repetido en el archivo");
        return id;
    }

    private static UUID renovar(Set<UUID> vistos, UUID origen) {
        if (!vistos.add(origen)) throw invalido("Identificador repetido en el archivo");
        return UUID.randomUUID();
    }

    private static UUID referencia(Map<UUID, UUID> nuevos, UUID id, String tipo) {
        UUID nuevo = nuevos.get(id);
        if (nuevo == null) throw invalido("Referencia a " + tipo + " ausente del archivo");
        return nuevo;
    }

    private static UUID ejercicio(UUID id, Set<String> catalogo, Map<UUID, UUID> nuevos) {
        return catalogo.contains(id.toString()) ? id : referencia(nuevos, id, "ejercicio propio");
    }

    private static void validarFecha(Instant fecha) {
        if (fecha.isBefore(FECHA_MINIMA) || fecha.isAfter(FECHA_MAXIMA)) throw invalido("Fecha de sesión fuera de rango");
    }

    private void cuentaActiva(String usuario, boolean escritura) {
        String sql = "SELECT id FROM usuario WHERE id=? AND deleted_at IS NULL";
        if (db.queryForList(sql + (escritura ? " FOR UPDATE" : ""), String.class, usuario).isEmpty()) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "La cuenta ya no existe");
        }
    }

    private String huella(Paquete paquete) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(json.writeValueAsBytes(paquete)));
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException("SHA-256 no disponible", error);
        }
    }

    private static Resultado resumen(UUID id, Paquete paquete, boolean repetida) {
        long series = 0, valores = 0;
        for (Entrenamiento sesion : paquete.sesiones()) {
            for (var ejercicio : sesion.datos().ejercicios()) {
                series += ejercicio.series().size();
                for (var serie : ejercicio.series()) {
                    if (serie.valoresColumnas() != null) valores += serie.valoresColumnas().size();
                }
            }
        }
        return new Resultado(id, repetida, paquete.ejerciciosPropios().size(), paquete.columnas().size(),
                paquete.rutinas().size(), paquete.sesiones().size(), series, valores);
    }

    private static ApiException invalido(String mensaje) {
        return new ApiException(HttpStatus.BAD_REQUEST, mensaje);
    }
}
