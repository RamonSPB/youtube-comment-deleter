/**
 * BACKGROUND SERVICE WORKER
 * ==========================
 * En Manifest V3, el popup es efímero: Chrome lo destruye cada vez que el usuario
 * lo cierra, perdiendo todas las variables en memoria.
 *
 * Este service worker actúa de dos formas:
 *
 *   1. PERSISTENCIA DE ESTADO
 *      Guarda en chrome.storage.local el contador y el estado de ejecución.
 *      Cuando el popup se reabre, lee ese storage para restaurar lo que se perdió.
 *
 *   2. RELAY DE MENSAJES
 *      content.js no puede enviar mensajes directamente al popup si está cerrado
 *      (fallaría silenciosamente). Los mensajes pasan primero por aquí:
 *        content.js → background.js → popup.js (si está abierto)
 *      Si el popup está cerrado, chrome.runtime.sendMessage lanza un error que
 *      capturamos con .catch(() => {}) para no interrumpir el flujo.
 *
 * NOTA: El service worker también puede ser terminado por Chrome en cualquier momento
 * para ahorrar memoria. Por eso el estado se persiste en storage y no en variables globales.
 */

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.set({ deletedCount: 0, isRunning: false });
});

chrome.runtime.onMessage.addListener((request) => {
  if (request.action === 'updateCount') {
    chrome.storage.local.set({ deletedCount: request.count });
    chrome.runtime.sendMessage(request).catch(() => {});
  }
  if (request.action === 'statusUpdate') {
    chrome.storage.local.set({
      lastStatus: request.message,
      lastStatusType: request.type,
      isRunning: request.type === 'progress',
    });
    chrome.runtime.sendMessage(request).catch(() => {});
  }
});
