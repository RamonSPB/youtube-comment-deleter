/**
 * POPUP
 * =====
 * Interfaz de usuario de la extensión. Se ejecuta cada vez que el usuario
 * abre el popup y se destruye cuando lo cierra.
 *
 * FLUJO DE INICIO:
 *   1. Al abrirse, lee chrome.storage.local para restaurar el contador y estado previos.
 *   2. El usuario hace clic en "Iniciar borrado".
 *   3. Se verifica que el tab activo es myactivity.google.com.
 *   4. Se envía el mensaje { action: 'startDeletion' } al content script del tab.
 *   5. El content script responde { success: true } y empieza el bucle de borrado.
 *   6. Durante la ejecución, content.js → background.js → popup.js envían
 *      actualizaciones de conteo y estado en tiempo real.
 *
 * MANEJO DE ERRORES:
 *   Si chrome.runtime.lastError está presente en la respuesta del sendMessage,
 *   significa que content.js no está activo (la página no está cargada o no
 *   se inyectó el script). Se muestra un mensaje para que el usuario recargue.
 */

let isRunning = false;
let deletedCount = 0;

// Al abrir el popup, restaurar el estado desde storage
document.addEventListener('DOMContentLoaded', () => {
  chrome.storage.local.get(['deletedCount', 'isRunning', 'lastStatus', 'lastStatusType'], (data) => {
    deletedCount = data.deletedCount || 0;
    isRunning = data.isRunning || false;
    updateCounter();
    if (isRunning) {
      updateStatus('Borrado en proceso...', 'progress');
    } else if (data.lastStatus) {
      updateStatus(data.lastStatus, data.lastStatusType || 'progress');
    }
  });
});

document.getElementById('startBtn').addEventListener('click', () => {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const url = tabs[0]?.url || '';
    if (!url.includes('myactivity.google.com')) {
      updateStatus('Ve a myactivity.google.com primero', 'error');
      return;
    }

    isRunning = true;
    deletedCount = 0;
    chrome.storage.local.set({ deletedCount: 0, isRunning: true, lastStatus: null });
    updateCounter();
    updateStatus('Iniciando borrado...', 'progress');

    chrome.tabs.sendMessage(tabs[0].id, { action: 'startDeletion' }, (response) => {
      if (chrome.runtime.lastError || !response?.success) {
        // content.js no responde: probablemente la página no está cargada
        updateStatus('Error: recarga la página e inténtalo de nuevo', 'error');
        isRunning = false;
        return;
      }
      updateStatus('Borrado en proceso...', 'progress');
    });
  });
});

document.getElementById('stopBtn').addEventListener('click', () => {
  isRunning = false;
  chrome.storage.local.set({ isRunning: false });
  updateStatus('Borrado detenido', 'error');
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (tabs[0]) chrome.tabs.sendMessage(tabs[0].id, { action: 'stopDeletion' });
  });
});

// Recibir actualizaciones en tiempo real desde background.js (que las retransmite de content.js)
chrome.runtime.onMessage.addListener((request) => {
  if (request.action === 'updateCount') {
    deletedCount = request.count;
    updateCounter();
  }
  if (request.action === 'statusUpdate') {
    updateStatus(request.message, request.type);
    if (request.type === 'success' || request.type === 'error') {
      isRunning = false;
    }
  }
});

function updateCounter() {
  document.getElementById('counter').textContent = `Comentarios borrados: ${deletedCount}`;
}

function updateStatus(message, type) {
  const el = document.getElementById('status');
  el.textContent = message;
  el.className = `status ${type}`;
}
