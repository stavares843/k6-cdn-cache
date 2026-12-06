// The k6 built-ins this package imports, described just enough to compile.
declare module 'k6/metrics' {
  type Tags = Record<string, string | number | boolean>;
  class Metric {
    constructor(name: string, isTime?: boolean);
    name: string;
    add(value: number | boolean, tags?: Tags): void;
  }
  export class Rate extends Metric {}
  export class Counter extends Metric {}
  export class Trend extends Metric {}
}
