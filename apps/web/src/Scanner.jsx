import { useEffect, useId, useState } from 'react'

export default function Scanner({ onRead, onClose }) {
  const id = useId().replace(/[^a-z0-9]/gi, 'x')
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    let decoded = false
    let scanner
    const run = (async () => {
      try {
        const { Html5Qrcode } = await import('html5-qrcode')
        if (!active) return
        scanner = new Html5Qrcode(id, { verbose: false })
        await scanner.start(
          { facingMode: 'environment' }, { fps: 10 },
          code => {
            if (!active || decoded) return
            decoded = true
            onRead(code)
          },
        )
      } catch {
        if (active) setError('Camera unavailable. Try typing the barcode or using a USB scanner.')
      }
    })()
    return () => {
      active = false
      void run.then(async () => {
        if (!scanner) return
        if (scanner.isScanning) await scanner.stop()
        const element = document.getElementById(id)
        if (element) scanner.clear()
      }).catch(console.warn)
    }
  }, [id, onRead])

  return (
    <section className="panel my-4 p-4" aria-label="Camera barcode scanner">
      <div className="mb-2 flex items-center justify-between">
        <strong>Camera scanner</strong>
        <button className="secondary" onClick={onClose}>Close camera</button>
      </div>
      {error && <p role="alert" className="error">{error}</p>}
      <div id={id} className="mx-auto max-w-md" />
    </section>
  )
}
