import { z } from 'zod'

export const lexicalType = 'extensions.learn_english.lexical.v1'

export const lexicalSchema = z.object({
  text: z.string(),
  pos: z
    .array(
      z.enum([
        'noun',
        'verb',
        'adjective',
        'adverb',
        'pronoun',
        'preposition',
        'conjunction',
        'interjection',
        'determiner',
        'article',
        'numeral',
        'particle',
      ])
    )
    .default([]),
})

export type LexicalItem = z.infer<typeof lexicalSchema>
export type PartOfSpeech = LexicalItem['pos'][number]
