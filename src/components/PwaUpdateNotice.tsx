import { useRegisterSW } from 'virtual:pwa-register/react'

// Evita recargar en mitad de un formulario financiero.
// El usuario decide cuándo instalar la actualización disponible.
export default function PwaUpdateNotice() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW()

  if (!needRefresh) return null

  return (
    <aside className="pwa-update-notice" role="status" aria-live="polite">
      <div className="pwa-update-message">
        <strong>Hay una actualización disponible</strong>
        <span>Guarda lo que estés haciendo antes de actualizar.</span>
      </div>
      <div className="pwa-update-actions">
        <button type="button" className="pwa-update-later" onClick={() => setNeedRefresh(false)}>
          Más tarde
        </button>
        <button type="button" className="pwa-update-now" onClick={() => void updateServiceWorker(true)}>
          Actualizar
        </button>
      </div>
    </aside>
  )
}
