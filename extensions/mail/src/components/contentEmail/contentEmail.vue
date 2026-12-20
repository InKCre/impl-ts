<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { InkButton } from '@inkcre/ui-web'
import { getInfoBaseRouter, type SolvedContentRendererProps } from '@inkcre/core'

import type { EmailResolver } from '../../resolver'
import MimePartItem from '../contentMimePart/MimePartItem.vue'
import { mailingListName, type SolvedEmail } from '../../schema'
import { readingBodies } from '../../newsletter'
import MailBody from '../MailBody.vue'

const props = defineProps<SolvedContentRendererProps<SolvedEmail, EmailResolver>>()
const router = getInfoBaseRouter()
const email = ref(props.solvedContent)
type Download = { status: 'loading'; error?: never } | { status: 'failed'; error: string }
const downloads = ref(new Map<number, Download>())

watch(
  () => props.solvedContent,
  (value) => {
    email.value = value
  }
)

const participants = computed(() => {
  const grouped = new Map<string, SolvedEmail['participants']>()
  for (const participant of email.value.participants) {
    const { role } = participant.relation
    const values = grouped.get(role) ?? []
    values.push(participant)
    grouped.set(role, values)
  }
  return grouped
})

const sender = computed(() => {
  const senders = participants.value.get('from') ?? participants.value.get('sender') ?? []
  return senders
    .map(({ relation, address }) => relation.display_name || address.solvedContent.address)
    .join(', ')
})

function formatAddresses(group: SolvedEmail['participants']): string {
  return group
    .map(({ relation, address }) => {
      const name = relation.display_name
      const value = address.solvedContent.address
      return name ? `${name} <${value}>` : value
    })
    .join(', ')
}
const attachments = computed(() =>
  email.value.mimeParts.filter((part) => part.relation.role === 'attachment')
)
const inlineParts = computed(() =>
  email.value.mimeParts.filter((part) => part.relation.role === 'inline')
)
const conversations = computed(() => {
  const parents = new Set(email.value.parents.map((part) => part.block.id))
  return [
    ...email.value.parents,
    ...email.value.references.filter((part) => !parents.has(part.block.id)),
  ]
})

const mailboxes = computed(() =>
  email.value.mailboxes.map(({ mailbox, relation }) => ({
    id: mailbox.block.id,
    name: mailbox.solvedContent.name,
    flags:
      relation.flags ??
      email.value.flags
        .filter((item) => item.mailboxId === mailbox.block.id)
        .map((item) => item.flag.solvedContent),
  }))
)
const unscopedFlags = computed(() =>
  email.value.flags.filter((item) => !mailboxes.value.some((box) => box.id === item.mailboxId))
)

const bodies = computed(() => readingBodies(email.value.bodies))
const mailingListLabel = computed(() =>
  email.value.mailingLists.every((item) => item.solvedContent.as_newsletter)
    ? '所属刊物'
    : '所属邮件列表'
)

async function materialize(block: number): Promise<void> {
  if (downloads.value.get(block)?.status === 'loading') return
  downloads.value.set(block, { status: 'loading' })
  try {
    email.value = await props.resolver.materializeMimePart(block)
    downloads.value.delete(block)
  } catch (cause) {
    downloads.value.set(block, {
      status: 'failed',
      error: cause instanceof Error ? cause.message : String(cause),
    })
  }
}

function navigate(block: number): void {
  void router.push({ name: 'block', block })
}
</script>

<template>
  <article class="content-email">
    <header class="content-email__header">
      <h2>{{ email.root.subject || '(no subject)' }}</h2>
      <p v-if="sender" class="content-email__sender">{{ sender }}</p>
      <time v-if="email.root.authored_at" :datetime="email.root.authored_at.toISOString()">{{
        email.root.authored_at.toLocaleString()
      }}</time>
      <details
        v-if="participants.size || email.mailboxes.length || email.flags.length"
        class="content-email__details"
      >
        <summary>Message details</summary>
        <dl>
          <template v-for="[role, values] in participants" :key="role">
            <dt>{{ role.replace(/_/g, ' ') }}</dt>
            <dd>{{ formatAddresses(values) }}</dd>
          </template>
          <template v-if="mailboxes.length">
            <dt>Mailboxes</dt>
            <dd>
              <div v-for="box in mailboxes" :key="box.id">
                {{ box.name
                }}<template v-if="box.flags.length">
                  ·
                  <span
                    v-for="(flag, index) in box.flags"
                    :key="flag.name"
                    :title="flag.description ?? undefined"
                    >{{ index ? ', ' : '' }}{{ flag.name }}</span
                  >
                </template>
              </div>
            </dd>
          </template>
          <template v-if="unscopedFlags.length">
            <dt>Legacy flags</dt>
            <dd>{{ unscopedFlags.map((item) => item.flag.solvedContent.name).join(', ') }}</dd>
          </template>
        </dl>
      </details>
    </header>
    <nav v-if="email.mailingLists.length" :aria-label="mailingListLabel">
      <InkButton
        v-for="publication in email.mailingLists"
        :key="publication.block.id"
        @click="router.push({ name: 'solved-content', block: publication.block.id })"
      >
        {{ mailingListName(publication.solvedContent) }} ·
        {{ publication.solvedContent.as_newsletter ? '查看各期' : '查看列表' }}
      </InkButton>
    </nav>
    <MailBody
      v-for="body in bodies"
      :key="body.block.id"
      :block="body.block"
      :content="body.solvedContent"
      :embedded="email.embedded"
    />
    <p v-if="!bodies.length" class="content-email__empty">No body content</p>
    <section v-if="attachments.length" class="content-email__parts" aria-label="Attachments">
      <h3>
        Attachments <span>{{ attachments.length }}</span>
      </h3>
      <ul>
        <li v-for="part in attachments" :key="part.block.id" class="content-email__part">
          <MimePartItem
            :content="part.solvedContent"
            :loading="downloads.get(part.block.id)?.status === 'loading'"
            :error="downloads.get(part.block.id)?.error"
            @download="materialize(part.block.id)"
          />
        </li>
      </ul>
    </section>
    <details v-if="inlineParts.length" class="content-email__details">
      <summary>Inline content · {{ inlineParts.length }}</summary>
      <ul>
        <li v-for="part in inlineParts" :key="part.block.id" class="content-email__part">
          <MimePartItem
            :content="part.solvedContent"
            :loading="downloads.get(part.block.id)?.status === 'loading'"
            :error="downloads.get(part.block.id)?.error"
            @download="materialize(part.block.id)"
          />
        </li>
      </ul>
    </details>
    <details v-if="conversations.length" class="content-email__details">
      <summary>Related messages · {{ conversations.length }}</summary>
      <ul>
        <li v-for="target in conversations" :key="target.block.id">
          <button
            type="button"
            class="content-email__message-link"
            @click="navigate(target.block.id)"
          >
            {{
              target.solvedContent.subject ||
              target.solvedContent.message_id ||
              `Message #${target.block.id}`
            }}
          </button>
        </li>
      </ul>
    </details>
  </article>
</template>

<style scoped lang="scss" src="./contentEmail.scss" />
