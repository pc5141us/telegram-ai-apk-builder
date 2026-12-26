// In-memory mock of `sdk/db` for offline testing of tgcloud modules.

function col(name, type, opts = {}) {
  const descriptor = {
    name,
    type,
    opts,
    _pk: false,
    _autoIncrement: false,
    _notNull: false,
    _default: undefined,
    primaryKey(o = {}) {
      this._pk = true;
      this._autoIncrement = Boolean(o.autoIncrement);
      return this;
    },
    notNull() {
      this._notNull = true;
      return this;
    },
    default(val) {
      this._default = val;
      return this;
    },
    unique() {
      return this;
    },
  };
  return descriptor;
}

export const integer = (name, opts) => col(name, 'integer', opts);
export const text = (name, opts) => col(name, 'text', opts);
export const boolean = (name) => col(name, 'boolean', { mode: 'boolean' });
export const json = (name) => col(name, 'json', { mode: 'json' });
export const index = (name) => ({
  name,
  on(...cols) {
    return { name, cols };
  },
});

export function table(tableName, columns, extra) {
  const t = { __tableName: tableName, __columns: columns };
  for (const [jsKey, colDef] of Object.entries(columns)) {
    colDef._jsKey = jsKey;
    colDef._table = tableName;
    t[jsKey] = colDef;
  }
  if (typeof extra === 'function') {
    extra(t);
  }
  return t;
}

export function sql(strings, ...values) {
  return { __sql: true, strings, values };
}

export const eq = (column, value) => ({ op: 'eq', column, value });
export const lte = (column, value) => ({ op: 'lte', column, value });
export const and = (...conds) => ({ op: 'and', conds });
export const desc = (column) => ({ dir: 'desc', column });
export const asc = (column) => ({ dir: 'asc', column });
