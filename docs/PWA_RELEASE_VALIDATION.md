# Dinero Libre 2.0 — validación PWA para cierre

## Alcance y seguridad
- PWA instalada = acceso rápido, íconos y shell estática. **No** es contabilidad offline.
- No cachear respuestas de Supabase (cuentas, pagos, tarjetas, usuarios o saldos).
- Sin red no se permiten nuevas operaciones. La aplicación muestra «Sin conexión».
- Una actualización nueva **no** debe recargar formularios de manera automática.
- La pantalla de Inicio sigue mostrando obligaciones como filas seleccionables, sin botones repetidos.

## Verificación automatizada
```bash
npm ci
npm run lint
npm run build
node --test tests/*.test.ts
node scripts/check-pwa-build.mjs
```
El script comprueba que existan `dist/index.html`, `dist/sw.js`, manifiesto,
íconos PNG 192/512 y maskable con dimensiones correctas. También comprueba la
política `registerType: 'prompt'` y que no exista caché API configurada.
GitHub Actions ejecuta el script automáticamente en la rama feature.

## Prueba manual real (HTTPS o localhost)
**No usar `npm run dev` para probar el service worker de producción.**
Ejecutar después de `npm run build`:

```bash
npm run preview
```

1. Abrir `http://localhost:4173` en Chrome/Edge y verificar instalación disponible.
   En iOS Safari: Compartir → Agregar a pantalla de inicio.
2. Instalar la PWA y abrirla; el ícono debe verse correctamente, con título Dinero Libre.
3. Con conexión y sesión válida, entrar a Movimientos, abrir registro de gasto e
   introducir información **sin guardar**. Mantener el formulario abierto.
4. Publicar una nueva compilación en el **mismo origen**, o simular otra versión
   de `sw.js` en entorno de pruebas. Al detectar actualización debe aparecer
   aviso discreto. **No** debe recargar automáticamente ni perder el formulario.
5. Pulsar **Más tarde**: la página debe mantenerse intacta. Con otra actualización
   o al volver a abrir la app, puede aparecer un nuevo aviso.
6. Cuando no haya formularios pendientes, pulsar **Actualizar** y verificar que
   aparezca la versión nueva sin errores.
7. Simular sin conexión (DevTools Network → Offline o modo avión). La pantalla
   debe indicar **Sin conexión**, sin mostrar saldos antiguos como actuales.
   No deben registrarse pagos/gastos offline ni colas de sincronización.
8. Recuperar conexión: verificar que regresa a la app, que consulta datos
   actualizados y que se conservan los movimientos del espacio seleccionado.
9. Revisar Network/Storage/Cache Storage: solo recursos de la aplicación
   deben permanecer en caché. No almacenar JSON de Supabase.
10. Probar 360×740, 400×832 y escritorio: aviso de actualización accesible,
    menú FAB, navegación inferior, modales y cierre sin cortes de pantalla.

## Criterio de aprobación
Marcar la PWA como validada **solo** cuando los diez pasos manuales estén
confirmados. Las pruebas de CI comprueban la estructura del build, pero
no reemplazan la comprobación de instalación, actualización y reconexión en
un navegador/dispositivo real.
