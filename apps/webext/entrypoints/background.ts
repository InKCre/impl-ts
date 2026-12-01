import { browser } from 'wxt/browser'
import { initializeBrowserAutomation } from '~/logic/browser-automation/runtime'
import {
  handleCollectionMessage,
  handlesCollectionMessage,
  initializeCollection,
  refreshPeers,
  syncAutomaticScripts,
  wakeWork,
} from '~/logic/collection/runtime'

export default defineBackground(() => {
  initializeBrowserAutomation()
  const initialized = initializeCollection()
  initialized
    .then(() => Promise.all([wakeWork(), refreshPeers()]))
    .catch((error) => console.error('Collection startup failed:', error))
  browser.runtime.onMessage.addListener((message, sender) => {
    if (!handlesCollectionMessage(message)) return
    return initialized
      .then(() => handleCollectionMessage(message, sender))
      .then(
        (value) => ({ ok: true, value }),
        (error: unknown) => ({
          ok: false,
          error:
            error && typeof error === 'object' && 'message' in error
              ? String(error.message)
              : String(error),
        })
      )
  })
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === 'inkcre-collection')
      void initialized
        .then(() => Promise.all([wakeWork(), refreshPeers()]))
        .catch((error) => console.error('Collection batch failed:', error))
  })
  function syncCollectionPermissions() {
    void initialized
      .then(syncAutomaticScripts)
      .catch((error) => console.error('Collection script synchronization failed:', error))
  }
  syncCollectionPermissions()
  browser.permissions.onAdded.addListener(syncCollectionPermissions)
  browser.permissions.onRemoved.addListener(syncCollectionPermissions)
})
