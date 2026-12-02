import { useState, type FormEvent } from 'react'
import { formatPen, toCents } from '../lib/financialSummary'

type MonthlySavingsPanelProps = {
  amount: string | number | null
  isLoading: boolean
  error: string | null
  onRetry: () => void
  onSave: (amount: number) => Promise<string | null>
  onDelete: () => Promise<string | null>
}

function MonthlySavingsPanel({ amount, isLoading, error, onRetry, onSave, onDelete }: MonthlySavingsPanelProps) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(amount ? String(amount) : '')
  const [isSaving, setIsSaving] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (isSaving) return
    const normalizedValue = value.replace(',', '.')
    if (!/^\d+(?:\.\d{1,2})?$/.test(normalizedValue) || Number(normalizedValue) <= 0) {
      setMessage('Ingresa un monto positivo con un máximo de dos decimales.')
      return
    }
    setIsSaving(true)
    setMessage(null)
    const result = await onSave(Number(normalizedValue))
    setIsSaving(false)
    if (result) { setMessage(result); return }
    setEditing(false)
    setMessage('Reserva mensual guardada.')
  }

  const remove = async () => {
    if (isSaving || !window.confirm('¿Eliminar la reserva de ahorro de este período?')) return
    setIsSaving(true)
    setMessage(null)
    const result = await onDelete()
    setIsSaving(false)
    setMessage(result ?? 'Reserva mensual eliminada.')
  }

  if (isLoading) return <section className="savings-panel"><p className="transaction-state">Cargando reserva mensual…</p></section>
  if (error) return <section className="savings-panel"><p className="transaction-state error">{error} <button onClick={onRetry}>Reintentar</button></p></section>

  return <section className="savings-panel ux-savings-simple" aria-labelledby="savings-title">
    <div className="section-heading"><div><p className="eyebrow">AHORRO DEL MES</p><h2 id="savings-title">Mi reserva</h2></div></div>
    {editing ? <form className="ux-savings-edit" onSubmit={submit}>
      <label>¿Cuánto quieres reservar este mes?
        <span className="ux-savings-money"><span>S/</span><input value={value} onChange={(event) => setValue(event.target.value)} inputMode="decimal" autoFocus placeholder="0.00" required disabled={isSaving}/></span>
      </label>
      <p>Este dinero se separa de tu disponible estimado, pero no se registra como gasto.</p>
      <div className="ux-savings-actions">
        <button type="button" className="text-button" onClick={() => setEditing(false)} disabled={isSaving}>Cancelar</button>
        <button type="submit" className="ux-savings-primary" disabled={isSaving}>{isSaving ? 'Guardando…' : 'Guardar reserva'}</button>
      </div>
    </form> : <div className="ux-savings-card">
      <span>{amount === null ? 'Sin reserva configurada' : 'Reservado para este mes'}</span>
      <strong>{formatPen(toCents(amount ?? 0))}</strong>
      <p>Reservar no es gastar. Puedes modificar este importe cuando lo necesites.</p>
      <button className="ux-savings-primary" type="button" onClick={() => { setValue(amount === null ? '' : String(amount)); setEditing(true) }}>{amount === null ? '+ Configurar reserva' : 'Modificar reserva'}</button>
      {amount !== null && <button type="button" className="text-button ux-savings-remove" disabled={isSaving} onClick={() => void remove()}>Quitar reserva de este mes</button>}
    </div>}
    {message && <p className="budget-message" role={message.includes('No pudimos') || message.includes('mayor') || message.includes('ya fue') ? 'alert' : 'status'}>{message}</p>}
  </section>
}

export default MonthlySavingsPanel
