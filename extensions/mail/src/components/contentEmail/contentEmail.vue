<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { InkButton } from '@inkcre/ui-web'
import { getInfoBaseRouter, type SolvedContentRendererProps } from '@inkcre/core'

import type { EmailResolver } from '../../resolver'
import MimePartItem from '../contentMimePart/MimePartItem.vue'
import type { SolvedEmail } from '../../schema'
import { readingBodies } from '../../newsletter'
import { useMailLabels } from '../labels'
import MailBody from '../MailBody.vue'

const props = defineProps<SolvedContentRendererProps<SolvedEmail, EmailResolver>>()
const tr = useMailLabels()
const router = getInfoBaseRouter()
const email = ref(props.solvedContent)
const materializing = ref<Set<number>>(new Set())
const materializeErrors = ref<Map<number, string>>(new Map())

watch(
  () => props.solvedContent,
  (value) => {
    email.value = value
  }
)

const participants = computed(() => {
  const labels = {
    from: tr('From', '发件人'),
    sender: tr('Sender', '代发人'),
    reply_to: tr('Reply to', '回复地址'),
    to: tr('To', '收件人'),
    cc: tr('Cc', '抄送'),
    bcc: tr('Bcc', '密送'),
  }
  const grouped = new Map<string, string[]>()
  for (const participant of [...email.value.participants].sort(
    (left, right) => left.relation.order - right.relation.order
  )) {
    const role = labels[participant.relation.role]
    const values = grouped.get(role) ?? []
    const name = participant.relation.display_name
    const address = participant.address.solvedContent.address
    values.push(name ? `${name} <${address}>` : address)
    grouped.set(role, values)
  }
  return [...grouped.entries()]
})

const sender = computed(() => {
  const from = email.value.participants.filter(
    (participant) => participant.relation.role === 'from'
  )
  const senders = from.length
    ? from
    : email.value.participants.filter((participant) => participant.relation.role === 'sender')
  return senders
    .sort((left, right) => left.relation.order - right.relation.order)
    .map(
      (participant) =>
        participant.relation.display_name || participant.address.solvedContent.address
    )
    .join(', ')
})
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

async function materialize(block: number): Promise<void> {
  if (materializing.value.has(block)) return
  materializing.value = new Set(materializing.value).add(block)
  const errors = new Map(materializeErrors.value)
  errors.delete(block)
  materializeErrors.value = errors
  try {
    const resolver = props.resolver
    const updated = await resolver.materializeMimePart(block)
    if (resolver === props.resolver) email.value = updated
  } catch (cause) {
    materializeErrors.value = new Map(materializeErrors.value).set(
      block,
      cause instanceof Error ? cause.message : String(cause)
    )
  } finally {
    const active = new Set(materializing.value)
    active.delete(block)
    materializing.value = active
  }
}

function navigate(block: number): void {
  void router.push({ name: 'block', block })
}
</script>

<template>
  <article class="content-email">
    <header class="content-email__header">
      <h2>{{ email.root.subject || tr('(no subject)', '无主题') }}</h2>
      <div class="content-email__byline">
        <strong v-if="sender">{{ sender }}</strong>
        <time v-if="email.root.authored_at" :datetime="email.root.authored_at.toISOString()">{{
          email.root.authored_at.toLocaleString()
        }}</time>
        <span v-if="attachments.length"
          >{{ tr('Attachments', '附件') }} · {{ attachments.length }}</span
        >
      </div>
      <details
        v-if="participants.length || email.mailboxes.length || email.flags.length"
        class="content-email__details"
      >
        <summary>{{ tr('Message details', '邮件详情') }}</summary>
        <dl>
          <template v-for="[role, values] in participants" :key="role">
            <dt>{{ role }}</dt>
            <dd>{{ values.join(', ') }}</dd>
          </template>
          <template v-if="mailboxes.length">
            <dt>{{ tr('Mailboxes', '文件夹') }}</dt>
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
            <dt>{{ tr('Legacy flags', '历史标记') }}</dt>
            <dd>{{ unscopedFlags.map((item) => item.flag.solvedContent.name).join(', ') }}</dd>
          </template>
        </dl>
      </details>
    </header>
    <nav v-if="email.mailingLists.length" aria-label="所属刊物">
      <InkButton
        v-for="publication in email.mailingLists"
        :key="publication.block.id"
        @click="router.push({ name: 'solved-content', block: publication.block.id })"
      >
        {{ publication.solvedContent.name || publication.solvedContent.list_id }} ·
        {{ tr('Browse issues', '查看各期') }}
      </InkButton>
    </nav>
    <MailBody
      v-for="body in bodies"
      :key="body.block.id"
      :block="body.block"
      :content="body.solvedContent"
      :embedded="email.embedded"
    />
    <p v-if="!bodies.length" class="content-email__empty">{{ tr('No body content', '无正文') }}</p>
    <section
      v-if="attachments.length"
      class="content-email__parts"
      :aria-label="tr('Attachments', '附件')"
    >
      <h3>
        {{ tr('Attachments', '附件') }} <span>{{ attachments.length }}</span>
      </h3>
      <ul>
        <li v-for="part in attachments" :key="part.block.id" class="content-email__part">
          <MimePartItem
            :content="part.solvedContent"
            :loading="materializing.has(part.block.id)"
            :error="materializeErrors.get(part.block.id)"
            @download="materialize(part.block.id)"
          />
        </li>
      </ul>
    </section>
    <details v-if="inlineParts.length" class="content-email__details">
      <summary>{{ tr('Inline content', '内嵌文件') }} · {{ inlineParts.length }}</summary>
      <ul>
        <li v-for="part in inlineParts" :key="part.block.id" class="content-email__part">
          <MimePartItem
            :content="part.solvedContent"
            :loading="materializing.has(part.block.id)"
            :error="materializeErrors.get(part.block.id)"
            @download="materialize(part.block.id)"
          />
        </li>
      </ul>
    </details>
    <details v-if="conversations.length" class="content-email__details">
      <summary>{{ tr('Related messages', '相关邮件') }} · {{ conversations.length }}</summary>
      <ul>
        <li v-for="target in conversations" :key="target.block.id">
          <button
            type="button"
            class="content-email__message-link"
            :aria-label="
              (email.parents.includes(target)
                ? tr('View reply target: ', '查看回复对象：')
                : tr('View reference: ', '查看引用：')) +
              (target.solvedContent.subject || target.solvedContent.message_id || target.block.id)
            "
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
