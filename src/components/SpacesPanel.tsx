import { useEffect, useState, type FormEvent } from 'react'
import type { User } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import type { FinancialSpace } from '../hooks/useSpaces'

type BusyAction = 'create' | 'invite' | 'join' | 'profile' | null

type SpaceMember = {
  user_id: string
  role: 'owner' | 'member'
}

type SpacesPanelProps = {
  userId: string
  userEmail: string
  displayName: string | null
  spaces: FinancialSpace[]
  selectedSpace: FinancialSpace | null
  isLoading: boolean
  error: string | null
  onRetry: () => void
  onSelectSpace: (spaceId: string) => void
  onUserUpdated: (user: User) => void
  onSignOut: () => void
}

function memberInitials(name: string | null) {
  if (!name) return '?'
  return name.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase()
}

function SpacesPanel({ userId, userEmail, displayName, spaces, selectedSpace, isLoading, error, onRetry, onSelectSpace, onUserUpdated, onSignOut }: SpacesPanelProps) {
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [invitationCode, setInvitationCode] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [busyAction, setBusyAction] = useState<BusyAction>(null)
  const [copied, setCopied] = useState(false)
  const [profileName, setProfileName] = useState(displayName ?? '')
  const [profileMessage, setProfileMessage] = useState<string | null>(null)
  const [members, setMembers] = useState<SpaceMember[]>([])
  const [membersSpaceId, setMembersSpaceId] = useState<string | null>(null)
  const [membersLoading, setMembersLoading] = useState(false)
  const [membersError, setMembersError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    const client = supabase
    if (!client || selectedSpace?.kind !== 'shared') return () => { active = false }

    const loadMembers = async () => {
      setMembersLoading(true)
      setMembersError(null)
      const { data, error: queryError } = await client
        .from('space_members')
        .select('user_id, role')
        .eq('space_id', selectedSpace.id)
        .order('created_at', { ascending: true })

      if (!active) return
      setMembersLoading(false)
      if (queryError) {
        setMembers([])
        setMembersSpaceId(selectedSpace.id)
        setMembersError('No pudimos cargar los integrantes de este espacio.')
        return
      }
      setMembers((data ?? []) as SpaceMember[])
      setMembersSpaceId(selectedSpace.id)
    }

    void loadMembers()
    return () => { active = false }
  }, [selectedSpace])

  const selectSpace = (spaceId: string) => {
    setInvitationCode(null)
    setCopied(false)
    onSelectSpace(spaceId)
  }

  const createSpace = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!supabase || busyAction || !name.trim()) return

    setBusyAction('create')
    setActionError(null)
    setMessage(null)
    const { error: rpcError } = await supabase.rpc('create_shared_space', { space_name: name.trim() })
    setBusyAction(null)

    if (rpcError) {
      setActionError('No pudimos crear el espacio compartido. Inténtalo nuevamente.')
      return
    }

    setName('')
    setMessage('Espacio compartido creado. Ya puedes seleccionarlo para generar un código.')
    onRetry()
  }

  const generateInvitation = async () => {
    if (!supabase || busyAction || !selectedSpace) return

    setBusyAction('invite')
    setActionError(null)
    setMessage(null)
    const { data, error: rpcError } = await supabase.rpc('create_space_invitation', { target_space_id: selectedSpace.id })
    setBusyAction(null)

    if (rpcError || !data) {
      setActionError('No pudimos generar el código. Verifica que seas propietario del espacio e inténtalo nuevamente.')
      return
    }

    setInvitationCode(data)
    setMessage('Código generado. Compártelo solo con la persona que deseas invitar.')
  }

  const joinSpace = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!supabase || busyAction || code.trim().length !== 8) return

    setBusyAction('join')
    setActionError(null)
    setMessage(null)
    const { data, error: rpcError } = await supabase.rpc('join_shared_space', { invitation_code: code.trim().toUpperCase() })
    setBusyAction(null)

    if (rpcError) {
      setActionError('No pudimos procesar el código. Inténtalo nuevamente más tarde.')
      return
    }

    if (!data) {
      setActionError('El código no es válido, venció, ya fue usado o debes esperar antes de intentarlo otra vez.')
      return
    }

    setCode('')
    setMessage('Te uniste al espacio compartido. Ya está disponible en tu selector de espacios.')
    onRetry()
  }

  const copyInvitation = async () => {
    if (!invitationCode || !navigator.clipboard) return
    try {
      await navigator.clipboard.writeText(invitationCode)
      setCopied(true)
    } catch {
      setActionError('No pudimos copiar el código. Selecciónalo y cópialo manualmente.')
    }
  }

  const updateProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const normalizedName = profileName.trim().replace(/\s+/g, ' ')
    if (!supabase || busyAction || normalizedName.length < 2 || normalizedName.length > 80) {
      setProfileMessage('El nombre debe tener entre 2 y 80 caracteres.')
      return
    }

    setBusyAction('profile')
    setProfileMessage(null)
    const { data, error: updateError } = await supabase.auth.updateUser({ data: { display_name: normalizedName } })
    setBusyAction(null)
    if (updateError) {
      setProfileMessage('No pudimos actualizar tu perfil. Inténtalo nuevamente.')
      return
    }
    setProfileName(normalizedName)
    onUserUpdated(data.user)
    setProfileMessage('Perfil actualizado correctamente.')
  }

  const selectedIsOwnedShared = selectedSpace?.kind === 'shared' && selectedSpace.owner_id === userId
  const selectedMembersAreLoaded = selectedSpace?.kind === 'shared' && membersSpaceId === selectedSpace.id

  return <section className="settings-panel" aria-labelledby="settings-title">
    <header className="settings-header">
      <p className="eyebrow">CONFIGURACIÓN</p>
      <h1 id="settings-title">Configuración</h1>
      <p>Administra tu cuenta y los espacios que compartes.</p>
    </header>

    <section className="settings-section" aria-labelledby="account-title">
      <h2 id="account-title" className="settings-section-title">Mi cuenta</h2>
      <div className="settings-surface">
        <div className="account-row">
          <span className="member-avatar" aria-hidden="true">{memberInitials(displayName)}</span>
          <div><strong>{displayName ?? 'Tu cuenta'}</strong><span>{userEmail || 'Cuenta de Dinero Libre'}</span></div>
        </div>
        <details className="settings-disclosure">
          <summary><span><strong>Nombre visible</strong><small>Cambia cómo aparece tu nombre</small></span><b>Editar</b></summary>
          <form className="settings-form" onSubmit={updateProfile}>
            <label>Nombre<input value={profileName} onChange={(event) => setProfileName(event.target.value)} maxLength={80} placeholder="Tu nombre" autoComplete="name" disabled={busyAction !== null} required /></label>
            <button className="spaces-primary" type="submit" disabled={busyAction !== null || profileName.trim().length < 2}>{busyAction === 'profile' ? 'Guardando…' : 'Guardar cambios'}</button>
            {profileMessage && <p className={`profile-feedback${profileMessage.startsWith('Perfil') ? ' success' : ''}`} role="status">{profileMessage}</p>}
          </form>
        </details>
        <button className="settings-sign-out" type="button" onClick={onSignOut}><span><strong>Cerrar sesión</strong><small>Salir de tu cuenta en este dispositivo</small></span><b>Salir</b></button>
      </div>
    </section>

    <section className="settings-section" aria-labelledby="spaces-title">
      <div className="settings-section-heading"><h2 id="spaces-title" className="settings-section-title">Mis espacios</h2>{!isLoading && !error && <span>{spaces.length}</span>}</div>
      {isLoading && <p className="spaces-state">Cargando tus espacios…</p>}
      {error && <div className="spaces-state error"><span>{error}</span><button onClick={onRetry}>Reintentar</button></div>}
      {!isLoading && !error && spaces.length === 0 && <p className="spaces-state">Aún no tienes espacios disponibles.</p>}

      <div className="settings-surface">
        {selectedSpace && <div className="active-space-row">
          <span className={`space-kind-icon ${selectedSpace.kind}`} aria-hidden="true">{selectedSpace.kind === 'personal' ? 'P' : 'C'}</span>
          <div><small>Espacio activo</small><strong>{selectedSpace.name}</strong><span>{selectedSpace.kind === 'personal' ? 'Personal' : 'Compartido'}</span></div>
          <b className="active-space-badge">Activo</b>
        </div>}
        {selectedSpace && spaces.length > 0 && <details className="settings-disclosure space-picker-disclosure">
          <summary><span><strong>Ver y cambiar espacios</strong><small>Elige dónde trabajar</small></span><b>Cambiar</b></summary>
          <div className="settings-space-list">
            {spaces.map((space) => <button type="button" className={space.id === selectedSpace.id ? 'selected' : ''} aria-current={space.id === selectedSpace.id ? 'true' : undefined} onClick={() => selectSpace(space.id)} key={space.id}>
              <span className={`space-kind-icon ${space.kind}`} aria-hidden="true">{space.kind === 'personal' ? 'P' : 'C'}</span>
              <span><strong>{space.name}</strong><small>{space.kind === 'personal' ? 'Personal' : 'Compartido'}</small></span>
              {space.id === selectedSpace.id && <b>Activo</b>}
            </button>)}
          </div>
        </details>}
        <details className="settings-disclosure">
          <summary><span><strong>Crear espacio compartido</strong><small>Para pareja, familia o equipo</small></span><b>Crear</b></summary>
          <form className="settings-form" onSubmit={createSpace}><label>Nombre del espacio<input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} placeholder="Ej. Hogar" autoComplete="off" disabled={busyAction !== null} required /></label><button className="spaces-primary" type="submit" disabled={busyAction !== null || !name.trim()}>{busyAction === 'create' ? 'Creando…' : 'Crear espacio'}</button></form>
        </details>
        <details className="settings-disclosure">
          <summary><span><strong>Unirme con un código</strong><small>Usa el código que recibiste</small></span><b>Unirme</b></summary>
          <form className="settings-form" onSubmit={joinSpace}><label>Código de 8 caracteres<input className="invite-input" value={code} onChange={(event) => setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8))} placeholder="ABCDEFGH" maxLength={8} autoCapitalize="characters" autoComplete="off" disabled={busyAction !== null} required /></label><button className="spaces-primary" type="submit" disabled={busyAction !== null || code.length !== 8}>{busyAction === 'join' ? 'Uniéndote…' : 'Unirme al espacio'}</button></form>
        </details>
      </div>
    </section>

    {selectedSpace?.kind === 'shared' && <section className="settings-section" aria-labelledby="sharing-title">
      <h2 id="sharing-title" className="settings-section-title">Integrantes e invitaciones</h2>
      <div className="settings-surface">
        <details className="settings-disclosure">
          <summary><span><strong>Integrantes</strong><small>Personas en {selectedSpace.name}</small></span><b>{selectedMembersAreLoaded && !membersLoading && !membersError ? members.length : 'Ver'}</b></summary>
          <div className="settings-disclosure-content">
            {(!selectedMembersAreLoaded || membersLoading) && <p className="members-state">Cargando integrantes…</p>}
            {selectedMembersAreLoaded && membersError && <p className="members-state error" role="alert">{membersError}</p>}
            {selectedMembersAreLoaded && !membersLoading && !membersError && <div className="members-list">
              {members.map((member) => {
                const isCurrentUser = member.user_id === userId
                const visibleName = isCurrentUser ? displayName ?? 'Tú' : null
                return <div className="member-row" key={member.user_id}>
                  <span className="member-avatar" aria-hidden="true">{memberInitials(visibleName)}</span>
                  <div><strong>{visibleName ?? 'Nombre no disponible'}</strong>{isCurrentUser && <small>Tú</small>}</div>
                  <span className={`member-role ${member.role}`}>{member.role === 'owner' ? 'Propietario' : 'Miembro'}</span>
                </div>
              })}
            </div>}
            {selectedMembersAreLoaded && members.some((member) => member.user_id !== userId) && <p className="members-privacy-note">Por privacidad, los nombres de otros integrantes no están disponibles.</p>}
          </div>
        </details>
        <details className="settings-disclosure">
          <summary><span><strong>Invitar personas</strong><small>{selectedIsOwnedShared ? `Genera un código para ${selectedSpace.name}` : 'Disponible para el propietario'}</small></span><b>Invitar</b></summary>
          <div className="settings-disclosure-content invitation-content">
            {selectedIsOwnedShared ? <><p>El código vence en 24 horas y se usa una sola vez.</p><button className="spaces-primary" type="button" onClick={generateInvitation} disabled={busyAction !== null}>{busyAction === 'invite' ? 'Generando…' : 'Generar código'}</button>{invitationCode && <div className="generated-code"><strong>{invitationCode}</strong><button type="button" onClick={copyInvitation}>{copied ? 'Copiado' : 'Copiar código'}</button><small>Compártelo solo con la persona que deseas invitar.</small></div>}</> : <p>Solo la persona propietaria puede generar códigos para este espacio.</p>}
          </div>
        </details>
      </div>
    </section>}
    {actionError && <p className="spaces-feedback settings-feedback error" role="alert">{actionError}</p>}
    {message && <p className="spaces-feedback settings-feedback success" role="status">{message}</p>}
  </section>
}

export default SpacesPanel
