package com.gymapp.backend.cuenta;

import java.util.Optional;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;

import jakarta.persistence.LockModeType;

public interface UsuarioRepository extends JpaRepository<Usuario, String> {

    /** Los correos se guardan siempre en minúsculas. */
    Optional<Usuario> findByEmailAndDeletedAtIsNull(String email);

    Optional<Usuario> findByGoogleSubAndDeletedAtIsNull(String googleSub);

    boolean existsByEmail(String email);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select u from Usuario u where u.id = :id and u.deletedAt is null")
    Optional<Usuario> buscarActivaParaEscritura(String id);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select u from Usuario u where u.email = :email and u.deletedAt is null")
    Optional<Usuario> buscarCorreoActivoParaEscritura(String email);
}
