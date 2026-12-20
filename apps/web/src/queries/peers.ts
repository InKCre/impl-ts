import { computed, reactive, watch } from 'vue'
import { queryOptions, useQuery, useQueryClient } from '@tanstack/vue-query'
import { configStore, Peer, PeerManager } from '@inkcre/core'
import { currentWebPeer, hasConnectedConfig as connected } from '@/core'
import { errorMessage } from '@/utils/format'

const peersQuery = queryOptions({ queryKey: ['peers', 'list'], queryFn: () => Peer.list() })

export function usePeers() {
  const client = useQueryClient()
  const currentPeerId = configStore.metaConfig.INKCRE_PEER_ID
  const list = useQuery({ ...peersQuery, enabled: connected })
  const live = useQuery({
    queryKey: ['peers', 'live'],
    queryFn: async () => new Set((await PeerManager.listLive()).map((peer) => peer.id)),
    enabled: connected,
  })

  watch(list.data, (peers) => {
    const self = peers?.find((peer) => peer.id === currentPeerId)
    if (self && currentPeerId === configStore.metaConfig.INKCRE_PEER_ID)
      currentWebPeer.value = { id: self.id, name: self.name }
  })

  function update(id: string, fields: Pick<Peer, 'name'> | Pick<Peer, 'config'>) {
    client.setQueryData(peersQuery.queryKey, (rows) =>
      rows?.map((peer) => (peer.id === id ? Object.assign(new Peer(peer), fields) : peer))
    )
    // A rename may also change the database's ordering.
    if ('name' in fields || list.isFetching.value) void client.invalidateQueries(peersQuery)
  }

  async function refresh() {
    const all = { queryKey: ['peers'] }
    await client.cancelQueries(all)
    await client.invalidateQueries(all)
  }

  return reactive({
    currentPeerId,
    peers: computed(() => list.data.value ?? []),
    livePeerIds: computed(() => live.data.value ?? new Set<string>()),
    loading: computed(() => list.isFetching.value || live.isFetching.value),
    error: computed(() => {
      const error = list.error.value ?? live.error.value
      return error ? errorMessage(error) : ''
    }),
    update,
    refresh,
  })
}
