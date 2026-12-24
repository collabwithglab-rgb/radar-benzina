/**
 * Radar Assistant Core
 * Questo file è l'entry point per tutte le interazioni dell'Assistente (le stelline ✨).
 * Attualmente avvia il modulo Tutorial, ma in futuro gestirà un menu interattivo,
 * ricerca vocale, e suggerimenti AI.
 */

window.RadarAssistant = {
  init() {
    this.bindEvents();
  },

  bindEvents() {
    const mainBtn = document.getElementById('tutorialStartBtn');
    const supportBtn = document.getElementById('radarinoSupportBtn');

    if (mainBtn) {
      mainBtn.addEventListener('click', (e) => this.handleAssistantClick(e));
    }
    
    if (supportBtn) {
      supportBtn.addEventListener('click', () => {
        // Chiudi il pannello impostazioni se aperto
        const settingsBtn = document.getElementById('searchSettingsBtn');
        if (settingsBtn && settingsBtn.classList.contains('is-open')) {
          settingsBtn.click();
        }
      });
    }
  },

  handleAssistantClick(e) {
    // IN FUTURO: Qui si aprirà una bottom-sheet / modal per scegliere tra:
    // 1. "✨ Fai una domanda"
    // 2. "📖 Rivedi il tutorial"
    
    // PER ADESSO: Avvia direttamente il tutorial (Skill corrente)
    this.launchTutorialSkill();
  },

  launchTutorialSkill() {
    if (window.RadarFocus && !window.RadarFocus.isOpen) {
      window.RadarFocus.open('tutorial');
    } else {
      if (typeof window.startRadarTutorial === 'function') {
        window.startRadarTutorial();
      }
    }
  }
};

// Inizializza l'assistente quando il DOM è pronto
document.addEventListener('DOMContentLoaded', () => {
  window.RadarAssistant.init();
});
