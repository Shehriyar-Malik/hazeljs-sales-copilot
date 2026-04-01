import { PromptRegistry, PromptTemplate } from '@hazeljs/prompts';

export const SALES_OUTREACH_PROMPT_KEY = 'sales:compose:first-touch';

export function registerSalesPrompts() {
  PromptRegistry.override(
    SALES_OUTREACH_PROMPT_KEY,
    new PromptTemplate<{
      name: string;
      company: string;
      useCase: string;
      grade: string;
      tone: string;
    }>(
      [
        'You are writing a concise B2B follow-up email.',
        'Prospect Name: {name}',
        'Company: {company}',
        'Use Case: {useCase}',
        'Lead Grade: {grade}',
        'Preferred Tone: {tone}',
        'Rules: Do not fabricate guarantees, logos, or pricing commitments.',
        'Output: Return only the email body text.',
      ].join('\n'),
      { name: 'Sales first-touch', version: '2026-Q2' }
    )
  );
}
