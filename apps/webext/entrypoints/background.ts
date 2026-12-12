import { reply } from '~/logic/collection/messages'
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
  const sync = () => initialized.then(() => Promise.all([wakeWork(), refreshPeers()]))
  void sync().catch((error) => console.error('Collection startup failed:', error))
  browser.runtime.onMessage.addListener((message, sender) => {
    if (!handlesCollectionMessage(message)) return
    return reply(initialized.then(() => handleCollectionMessage(message, sender)))
  })
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === 'inkcre-collection')
      void sync().catch((error) => console.error('Collection batch failed:', error))
  })
  browser.permissions.onRemoved.addListener(() => {
    void initialized.then(() => syncAutomaticScripts())
  })
})
