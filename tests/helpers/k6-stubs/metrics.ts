// In-memory stand-ins for k6/metrics; tests read and clear `samples`.
export interface Sample {
  value: number;
  tags: Record<string, string | number | boolean>;
}

const g = globalThis as typeof globalThis & { __k6metrics?: Map<string, Metric> };
export const registry: Map<string, Metric> = (g.__k6metrics = g.__k6metrics || new Map());

class Metric {
  declare type: string;
  declare name: string;
  declare isTime: boolean;
  declare samples: Sample[];

  constructor(type: string, name: string, isTime?: boolean) {
    this.type = type;
    this.name = name;
    this.isTime = Boolean(isTime);
    this.samples = [];
    registry.set(name, this);
  }

  add(value: number | boolean, tags?: Record<string, string | number | boolean>) {
    this.samples.push({ value: Number(value), tags: Object.assign({}, tags || {}) });
  }
}

export class Trend extends Metric {
  constructor(name: string, isTime?: boolean) {
    super('trend', name, isTime);
  }
}

export class Rate extends Metric {
  constructor(name: string) {
    super('rate', name);
  }
}

export class Counter extends Metric {
  constructor(name: string) {
    super('counter', name);
  }
}

export function clearSamples() {
  for (const m of registry.values()) m.samples = [];
}
