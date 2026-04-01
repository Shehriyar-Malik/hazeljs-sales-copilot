import { Body, Controller, Get, Post, Service, UsePipes } from '@hazeljs/core';
import { Agent, AgentEventType, AgentService, Delegate, Tool } from '@hazeljs/agent';
import { GuardrailPipe } from '@hazeljs/guardrails';
import { PromptRegistry } from '@hazeljs/prompts';
import { SALES_OUTREACH_PROMPT_KEY, registerSalesPrompts } from '../prompts/sales-prompts';
import { SalesMemoryService } from './sales-memory.service';

@Agent({
  name: 'QualificationAgent',
  description: 'Scores inbound leads and identifies next best action',
  systemPrompt: 'You are a B2B qualification specialist. Return clear scoring rationale.',
})
@Service()
export class QualificationAgent {
  @Tool({
    description: 'Score a lead using company size, budget, and urgency',
    parameters: [
      { name: 'companySize', type: 'number', description: 'Number of employees', required: true },
      { name: 'budget', type: 'number', description: 'Estimated monthly budget in USD', required: true },
      { name: 'urgency', type: 'string', description: 'Urgency value: low, medium, or high', required: true },
    ],
  })
  async scoreLead(input: { companySize: number; budget: number; urgency: string }) {
    let score = 0;
    if (input.companySize >= 50) score += 30;
    if (input.budget >= 5000) score += 40;
    if (input.urgency.toLowerCase() === 'high') score += 30;

    const grade = score >= 75 ? 'high' : score >= 45 ? 'medium' : 'low';
    return { score, grade, nextAction: grade === 'high' ? 'book-demo' : 'send-nurture-email' };
  }
}

@Agent({
  name: 'OutreachAgent',
  description: 'Creates personalized follow-up messages',
  systemPrompt: 'You write concise B2B follow-up emails without fabricated claims.',
})
@Service()
export class OutreachAgent {
  private ensureSalesPromptRegistered() {
    try {
      PromptRegistry.get(SALES_OUTREACH_PROMPT_KEY);
    } catch {
      registerSalesPrompts();
    }
  }

  @Tool({
    description: 'Generate outreach draft from lead details',
    parameters: [
      { name: 'name', type: 'string', description: 'Prospect first name', required: true },
      { name: 'company', type: 'string', description: 'Prospect company name', required: true },
      { name: 'useCase', type: 'string', description: 'Primary business use case', required: true },
      { name: 'grade', type: 'string', description: 'Qualification grade: high, medium, or low', required: true },
      { name: 'tone', type: 'string', description: 'Preferred writing tone', required: true },
    ],
  })
  async composeDraft(input: { name: string; company: string; useCase: string; grade: string; tone: string }) {
    this.ensureSalesPromptRegistered();

    const template = PromptRegistry.get<{
      name: string;
      company: string;
      useCase: string;
      grade: string;
      tone: string;
    }>(SALES_OUTREACH_PROMPT_KEY);

    const prompt = template.render(input, { strict: true });
    return {
      promptVersion: template.metadata.version,
      subject: `Next steps for ${input.company}`,
      body:
        `Hi ${input.name},\n\n` +
        `Thanks for sharing your ${input.useCase} goals. ` +
        `Given your priorities, I can share a practical rollout plan for your team.\n\n` +
        `Would a 20-minute call this week work?\n\nBest,\nSales Team`,
      tone: input.tone,
      renderedPromptPreview: prompt.slice(0, 220),
    };
  }

  @Tool({
    description: 'Send outreach email to a lead',
    requiresApproval: true,
    parameters: [
      { name: 'to', type: 'string', description: 'Recipient email address', required: true },
      { name: 'subject', type: 'string', description: 'Email subject line', required: true },
      { name: 'body', type: 'string', description: 'Email body content', required: true },
    ],
  })
  async sendEmail(input: { to: string; subject: string; body: string }) {
    return { status: 'queued', to: input.to, subject: input.subject };
  }
}

@Agent({
  name: 'SalesCopilotAgent',
  description: 'Orchestrates qualification and outreach in one response',
  systemPrompt: 'You are a sales copilot. Delegate to specialists and produce operator-ready output.',
})
@Service()
export class SalesCopilotAgent {
  constructor(
    private readonly agentService: AgentService,
    private readonly qualificationAgent: QualificationAgent,
    private readonly outreachAgent: OutreachAgent
  ) {}

  @Delegate({
    agent: 'QualificationAgent',
    description: 'Run qualification analysis for an inbound lead',
    inputField: 'input',
  })
  async runQualification(input: string): Promise<string> {
    return '';
  }

  @Delegate({
    agent: 'OutreachAgent',
    description: 'Generate a follow-up outreach draft',
    inputField: 'input',
  })
  async runOutreach(input: string): Promise<string> {
    return '';
  }

  async execute(message: string) {
    const parsed = this.parseLeadMessage(message);

    // Deterministic orchestration for operator-facing endpoint output.
    const qualification = await this.qualificationAgent.scoreLead({
      companySize: parsed.companySize,
      budget: parsed.budget,
      urgency: parsed.urgency,
    });

    const draft = await this.outreachAgent.composeDraft({
      name: parsed.name,
      company: parsed.company,
      useCase: parsed.useCase,
      grade: qualification.grade,
      tone: parsed.tone,
    });

    return {
      lead: {
        name: parsed.name,
        company: parsed.company,
        useCase: parsed.useCase,
      },
      qualification,
      outreach: draft,
    };
  }

  private parseLeadMessage(message: string) {
    const companySize = this.extractNumber(message, /companySize\s*[:=]\s*(\d+)/i) ?? 25;
    const budget = this.extractNumber(message, /budget\s*[:=]\s*(\d+)/i) ?? 1500;
    const urgency = this.extractString(message, /urgency\s*[:=]\s*(low|medium|high)/i) ?? 'medium';
    const useCase = this.extractString(message, /useCase\s*[:=]\s*([^,.]+)/i) ?? 'revenue operations';
    const name = this.extractString(message, /lead\s*:\s*([A-Za-z][A-Za-z\s'-]{0,40})\s+from/i) ?? 'Prospect';
    const company = this.extractCompany(message) ?? 'Target Company';
    const tone = this.extractString(message, /tone\s*[:=]\s*([A-Za-z-]+)/i) ?? 'consultative';

    return {
      companySize,
      budget,
      urgency: urgency.toLowerCase(),
      useCase: useCase.trim(),
      name: name.trim(),
      company: company.trim(),
      tone: tone.trim(),
    };
  }

  private extractNumber(text: string, pattern: RegExp) {
    const match = text.match(pattern);
    if (!match?.[1]) return null;
    const value = Number(match[1]);
    return Number.isFinite(value) ? value : null;
  }

  private extractString(text: string, pattern: RegExp) {
    const match = text.match(pattern);
    return match?.[1] ?? null;
  }

  private extractCompany(text: string) {
    const fromMatch = text.match(/from\s+(.+?)(?=(?:[.,]\s*(?:companySize|budget|urgency|useCase|tone)\s*[:=])|$)/i);
    if (!fromMatch?.[1]) return null;
    return fromMatch[1].replace(/[.,\s]+$/, '').trim();
  }
}

@Service()
export class SalesBootstrapService {
  constructor(private readonly agentService: AgentService) {}

  async onModuleInit() {
    registerSalesPrompts();

    // Demo-only so approval-required scenario is testable.
    // Remove this listener in production and approve from your admin workflow.
    const runtime = this.agentService.getRuntime();
    runtime.on(AgentEventType.TOOL_APPROVAL_REQUESTED, (event: any) => {
      runtime.approveToolExecution(event.data.requestId, 'demo-auto-approver');
    });
  }
}

@Controller('sales/copilot')
export class SalesCopilotController {
  constructor(
    private readonly salesCopilot: SalesCopilotAgent,
    private readonly agentService: AgentService,
    private readonly salesMemory: SalesMemoryService
  ) {}

  @Post()
  @UsePipes(GuardrailPipe)
  async run(@Body() body: { message: string }) {
    return { response: await this.salesCopilot.execute(body.message) };
  }

  @Post('supervisor')
  async supervisor(@Body() body: { message: string }) {
    const runtime = this.agentService.getRuntime();
    const supervisor = runtime.createSupervisor({
      name: 'sales-supervisor',
      workers: ['QualificationAgent', 'OutreachAgent'],
      systemPrompt:
        'Route scoring tasks to QualificationAgent and copywriting tasks to OutreachAgent. Combine when both are needed.',
      maxRounds: 6,
    });

    const result = await supervisor.run(body.message);
    return {
      response: result.response,
      rounds: result.rounds.map((r) => ({
        round: r.round,
        worker: r.decision.worker ?? 'supervisor',
        thought: r.decision.thought ?? null,
      })),
    };
  }

  @Post('memory/save')
  async saveMemory(@Body() body: { leadId: string; profile: Record<string, unknown> }) {
    const saved = await this.salesMemory.saveLeadProfile(body.leadId, body.profile);
    return { id: saved.id, leadId: body.leadId };
  }

  @Post('memory/get')
  async getMemory(@Body() body: { leadId: string }) {
    return { leadId: body.leadId, profile: await this.salesMemory.getLeadProfile(body.leadId) };
  }

  @Get('prompt-version')
  async promptVersion() {
    const tpl = PromptRegistry.get(SALES_OUTREACH_PROMPT_KEY);
    return { key: SALES_OUTREACH_PROMPT_KEY, version: tpl.metadata.version };
  }
}
