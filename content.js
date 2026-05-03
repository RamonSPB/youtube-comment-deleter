/**
 * ARQUITECTURA GENERAL
 * ====================
 * Este script se inyecta automáticamente en myactivity.google.com (declarado en manifest.json).
 * Escucha mensajes del popup (startDeletion / stopDeletion) y ejecuta el bucle de borrado.
 *
 * FLUJO DE BORRADO POR COMENTARIO
 * ================================
 * Google My Activity puede presentar dos variantes de UI:
 *
 *   Variante A — menú contextual (3 pasos):
 *     1. Hacer clic en el botón "⋮" (tres puntos) del item
 *     2. Hacer clic en la opción "Eliminar" del menú desplegable
 *     3. Confirmar en el diálogo modal que puede aparecer
 *
 *   Variante B — botón directo (2 pasos):
 *     1. Hacer clic en el botón "Eliminar elemento de actividad"
 *     2. Confirmar en el diálogo modal que puede aparecer
 *
 * Después de confirmar, Google muestra brevemente el estado "Eliminando..." en la tarjeta
 * y luego un toast "1 elemento eliminado". El código espera a que la tarjeta desaparezca
 * del DOM antes de pasar al siguiente comentario, lo que evita el doble conteo.
 *
 * SCROLL INFINITO
 * ===============
 * La página carga comentarios bajo demanda. Cuando no quedan botones visibles, el código
 * hace scroll al fondo y espera 2,5 s. Si aparecen nuevos items, continúa; si no, termina.
 *
 * COMUNICACIÓN CON EL POPUP
 * ==========================
 * El content script no puede escribir directamente en el popup (que puede estar cerrado).
 * Envía mensajes a background.js, que los persiste en chrome.storage.local y los retransmite
 * al popup si está abierto.
 */

let isDeleting = false;

/**
 * Selectores por orden de preferencia.
 * Se mantienen en arrays para que el código pruebe alternativas si Google cambia el HTML.
 *
 * IMPORTANTE: evitar selectores demasiado amplios como `button[jsname][aria-label*="eliminar"]`
 * porque también coinciden con el botón "Deshacer" del toast "1 elemento eliminado",
 * lo que provocaba doble conteo.
 */
const SELECTORS = {
  menuButton: [
    'button[aria-label*="Más opciones de acción"]',
    'button[aria-label*="More action options"]',
    'button[aria-label*="More options"]',
  ],
  directDeleteButton: [
    'button[aria-label*="Eliminar elemento de actividad"]',
    'button[aria-label*="Delete activity item"]',
  ],
  confirmDialog: [
    '[role="dialog"]',
    'mat-dialog-container',
    '.mat-dialog-container',
  ],
  // Contenedores de toast/snackbar — los botones dentro de estos se ignoran
  toastContainers: 'snack-bar-container, [role="status"], [role="alert"], .mat-snack-bar-container',
};

// Elementos ya procesados en esta sesión — evita re-clicar el mismo botón
// mientras la tarjeta está en estado "Eliminando..." (aún en el DOM)
const processedElements = new WeakSet();

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Espera a que aparezca un elemento en el DOM (polling cada 100 ms).
 * @param {string|string[]} selectors - Selector o array de selectores CSS
 * @param {number} timeout - Máximo tiempo de espera en ms
 * @returns {Element|null}
 */
async function waitForElement(selectors, timeout = 3000) {
  const list = Array.isArray(selectors) ? selectors : [selectors];
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    for (const sel of list) {
      const el = document.querySelector(sel);
      if (el) return el;
    }
    await sleep(100);
  }
  return null;
}

/**
 * Espera a que un elemento concreto desaparezca del DOM.
 * Esto confirma que Google procesó el borrado y evita que el bucle
 * vuelva a encontrar el mismo item en estado "Eliminando...".
 * @param {Element} element
 * @param {number} timeout - Máximo tiempo de espera en ms
 */
async function waitForRemoval(element, timeout = 5000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline && document.contains(element)) {
    await sleep(150);
  }
  await sleep(300); // margen extra para que el DOM se estabilice
}

/**
 * Busca el primer botón de borrado disponible que no esté:
 *   - Ya marcado como procesado (estado "Eliminando...")
 *   - Dentro de un toast/snackbar ("1 elemento eliminado", "Deshacer")
 *
 * @returns {{ type: 'menu'|'direct', element: Element }|null}
 */
function findDeleteTrigger() {
  const allSelectors = [
    ...SELECTORS.menuButton.map(s => ({ s, type: 'menu' })),
    ...SELECTORS.directDeleteButton.map(s => ({ s, type: 'direct' })),
  ];

  for (const { s, type } of allSelectors) {
    const elements = document.querySelectorAll(s);
    for (const el of elements) {
      if (processedElements.has(el)) continue;
      if (el.closest(SELECTORS.toastContainers)) continue; // ignorar toasts
      return { type, element: el };
    }
  }
  return null;
}

/**
 * Busca el botón de confirmación dentro de un diálogo por texto visible.
 * Usa el último botón como fallback (convención Material Design: acción principal al final).
 * @param {Element} dialog
 * @returns {Element|null}
 */
function findConfirmButton(dialog) {
  const buttons = Array.from(dialog.querySelectorAll('button'));
  return (
    buttons.find(b => {
      const t = b.textContent.trim().toLowerCase();
      return t === 'eliminar' || t === 'delete' || t === 'aceptar' || t === 'confirm' || t === 'ok';
    }) || buttons[buttons.length - 1]
  );
}

/**
 * Ejecuta el ciclo completo de borrado de UN comentario.
 *
 * @returns {Promise<true|false|'error'>}
 *   - true    → borrado completado con éxito
 *   - false   → no se encontraron más elementos (fin de lista)
 *   - 'error' → fallo recuperable (se reintenta hasta MAX_ERRORS veces)
 */
async function deleteOneComment() {
  const trigger = findDeleteTrigger();
  if (!trigger) return false;

  // Marcar el botón inmediatamente para no volver a procesarlo durante "Eliminando..."
  processedElements.add(trigger.element);

  // Guardar referencia a la tarjeta padre para detectar cuándo sale del DOM
  const card =
    trigger.element.closest('[jsmodel], [data-id], [jsdata], [jslog]') ||
    trigger.element.parentElement;

  trigger.element.click();
  await sleep(600);

  if (trigger.type === 'menu') {
    // Buscar la opción "Eliminar" dentro del menú desplegable por texto visible
    const allItems = document.querySelectorAll('[role="menuitem"], md-menu-item, .mat-menu-item');
    const deleteItem = Array.from(allItems).find(el => {
      const t = el.textContent.trim().toLowerCase();
      return t.includes('eliminar') || t.includes('delete');
    });

    if (!deleteItem) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await sleep(300);
      return 'error';
    }

    deleteItem.click();
    await sleep(600);
  }

  // Confirmar diálogo modal si aparece (no siempre está presente)
  const dialog = await waitForElement(SELECTORS.confirmDialog, 2000);
  if (dialog) {
    const confirmBtn = findConfirmButton(dialog);
    if (!confirmBtn) return 'error';
    confirmBtn.click();
  }

  // Esperar a que la tarjeta desaparezca del DOM.
  // Esto garantiza que Google procesó el borrado y evita el doble conteo
  // causado por re-encontrar la tarjeta en estado "Eliminando...".
  await waitForRemoval(card, 5000);

  return true;
}

/**
 * Hace scroll al fondo de la página y espera a que carguen nuevos items.
 * myactivity.google.com usa scroll infinito, no paginación.
 * @returns {Promise<boolean>} true si se cargaron nuevos elementos
 */
async function scrollAndWait() {
  const allSels = [...SELECTORS.menuButton, ...SELECTORS.directDeleteButton].join(',');
  const countBefore = document.querySelectorAll(allSels).length;
  window.scrollTo(0, document.body.scrollHeight);
  await sleep(2500);
  const countAfter = document.querySelectorAll(allSels).length;
  return countAfter > countBefore;
}

/**
 * Bucle principal de borrado.
 * Se detiene cuando: no hay más items, se superan MAX_ERRORS errores seguidos,
 * o el usuario pulsa "Detener".
 */
async function deleteAllComments() {
  let deletedCount = 0;
  let consecutiveErrors = 0;
  const MAX_ERRORS = 5;

  while (isDeleting) {
    const result = await deleteOneComment();

    if (result === false) {
      const loaded = await scrollAndWait();
      if (!loaded) {
        notifyComplete(deletedCount);
        break;
      }
      continue;
    }

    if (result === 'error') {
      consecutiveErrors++;
      if (consecutiveErrors >= MAX_ERRORS) {
        notifyError(deletedCount);
        break;
      }
      await sleep(500);
      continue;
    }

    consecutiveErrors = 0;
    deletedCount++;
    notifyProgress(deletedCount);
  }
}

// --- Notificaciones al popup ---

function notifyProgress(count) {
  chrome.storage.local.set({ deletedCount: count });
  chrome.runtime.sendMessage({ action: 'updateCount', count }).catch(() => {});
}

function notifyComplete(count) {
  isDeleting = false;
  chrome.storage.local.set({ deletedCount: count, isRunning: false });
  chrome.runtime.sendMessage({
    action: 'statusUpdate',
    message: `Completado: ${count} comentario${count !== 1 ? 's' : ''} borrado${count !== 1 ? 's' : ''}`,
    type: 'success',
  }).catch(() => {});
}

function notifyError(count) {
  isDeleting = false;
  chrome.storage.local.set({ isRunning: false });
  chrome.runtime.sendMessage({
    action: 'statusUpdate',
    message: `Detenido por errores consecutivos. Borrados: ${count}`,
    type: 'error',
  }).catch(() => {});
}

// --- Listener de mensajes del popup ---

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'startDeletion') {
    if (!isDeleting) {
      isDeleting = true;
      deleteAllComments();
    }
    sendResponse({ success: true });
    return true; // mantener el canal abierto para respuesta asíncrona (requerido en MV3)
  }
  if (request.action === 'stopDeletion') {
    isDeleting = false;
    sendResponse({ success: true });
    return true;
  }
  if (request.action === 'getStatus') {
    sendResponse({ isDeleting });
    return true;
  }
});
