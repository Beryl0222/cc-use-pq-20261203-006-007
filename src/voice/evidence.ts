
import type {Catalogue} from '../contract/model.js';

export interface EntityEvidence {
  entity: string;
  /** 可确证该身份的原展签来源编号（来自已登记、肯定极性的事实）。 */
  sources: string[];
  facts: string[];
}

/**
 * 原展签证据：按实际作者/作品身份汇总。
 * 作品看以它为主语的肯定事实，人物看指向它的作者事实；
 * 每条事实都带来源版次和引文。引语口径本身不产生目录事实，
 * 因此引语中的身份仍须回到这些已登记事实才能取得展签证据。
 */
export class LabelEvidence {
  private readonly table = new Map<string, EntityEvidence>();

  constructor(catalogue: Catalogue) {
    const remember = (entity: string, fact: string, source: string) => {
      const row = this.table.get(entity) ?? {entity, sources: [], facts: []};
      if (!row.facts.includes(fact)) row.facts.push(fact);
      if (!row.sources.includes(source)) row.sources.push(source);
      this.table.set(entity, row);
    };
    for (const fact of catalogue.facts) {
      if (fact.polarity !== 'asserted') continue;
      remember(fact.work, fact.id, fact.source);
      if (fact.predicate === 'author') remember(fact.target, fact.id, fact.source);
    }
    for (const row of this.table.values()) {
      row.facts.sort();
      row.sources.sort();
    }
  }

  of(entity: string): EntityEvidence | undefined {
    return this.table.get(entity);
  }

  has(entity: string): boolean {
    return (this.table.get(entity)?.sources.length ?? 0) > 0;
  }
}
