import { Service } from '@hazeljs/core';
import { MemoryCategory, MemoryService, createDefaultMemoryStore } from '@hazeljs/memory';

@Service()
export class SalesMemoryService {
  private readonly memory = new MemoryService(createDefaultMemoryStore());
  private initialized = false;

  private async ensureInit() {
    if (this.initialized) return;
    await this.memory.initialize();
    this.initialized = true;
  }

  async saveLeadProfile(leadId: string, profile: Record<string, unknown>) {
    await this.ensureInit();
    return this.memory.save({
      userId: `lead:${leadId}`,
      category: MemoryCategory.PROFILE,
      key: 'sales_profile',
      value: profile,
      confidence: 1,
      source: 'explicit',
      evidence: ['user-provided'],
    });
  }

  async getLeadProfile(leadId: string) {
    await this.ensureInit();
    const items = await this.memory.getByUserAndCategory(`lead:${leadId}`, MemoryCategory.PROFILE, {
      limit: 1,
      orderBy: 'updatedAt',
      order: 'desc',
    });
    return items[0]?.value ?? null;
  }
}
