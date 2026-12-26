// In-memory mock of `sdk` (db, api, fetch, kv, tasks, InputFile, FormData, BotApiError).

export class BotApiError extends Error {
  constructor(code, description, method = 'unknown', parameters = {}) {
    super(description);
    this.name = 'BotApiError';
    this.code = code;
    this.description = description;
    this.method = method;
    this.parameters = parameters;
  }
}

export class InputFile {
  constructor(bytes, filename, opts = {}) {
    this.bytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    this.filename = filename;
    this.type = opts.type || 'application/octet-stream';
  }
}

export class FormData {
  constructor() {
    this.entries = [];
  }
  append(name, value) {
    this.entries.push([name, value]);
  }
}

export const state = {
  tables: new Map(),
  kv: new Map(),
  apiCalls: [],
  fetchCalls: [],
  enqueuedTasks: [],
  fetchHandler: null,
  fileContents: new Map(),
  editMessageError: null,
};

export function resetState() {
  state.tables.clear();
  state.kv.clear();
  state.apiCalls = [];
  state.fetchCalls = [];
  state.enqueuedTasks = [];
  state.fetchHandler = null;
  state.fileContents.clear();
  state.editMessageError = null;
}

function getStore(tableObj) {
  const name = tableObj.__tableName;
  if (!state.tables.has(name)) {
    state.tables.set(name, { nextId: 1, rows: [] });
  }
  return state.tables.get(name);
}

function matches(row, cond) {
  if (!cond) return true;
  if (cond.op === 'eq') return row[cond.column._jsKey] === cond.value;
  if (cond.op === 'lte') return row[cond.column._jsKey] <= cond.value;
  if (cond.op === 'and') return cond.conds.every((c) => matches(row, c));
  return true;
}

function applyDefaults(tableObj, input, store) {
  const row = {};
  for (const [jsKey, colDef] of Object.entries(tableObj.__columns)) {
    if (input[jsKey] !== undefined) {
      row[jsKey] = input[jsKey];
    } else if (colDef._autoIncrement) {
      row[jsKey] = store.nextId++;
    } else if (colDef._default !== undefined && !colDef._default?.__sql) {
      row[jsKey] = colDef._default;
    } else if (colDef._default?.__sql) {
      row[jsKey] = new Date();
    } else {
      row[jsKey] = null;
    }
  }
  return row;
}

export const db = {
  select(projection) {
    return {
      _table: null,
      _where: null,
      _orderBy: null,
      _limit: null,
      _offset: 0,
      from(t) { this._table = t; return this; },
      where(c) { this._where = c; return this; },
      orderBy(o) { this._orderBy = o; return this; },
      limit(n) { this._limit = n; return this; },
      offset(n) { this._offset = n; return this; },
      async all() {
        const store = getStore(this._table);
        let rows = store.rows.filter((r) => matches(r, this._where));
        if (this._orderBy) {
          const key = this._orderBy.column._jsKey;
          const mult = this._orderBy.dir === 'desc' ? -1 : 1;
          rows = [...rows].sort((a, b) => (a[key] > b[key] ? mult : a[key] < b[key] ? -mult : 0));
        }
        if (this._offset) rows = rows.slice(this._offset);
        if (this._limit !== null) rows = rows.slice(0, this._limit);
        if (projection) {
          return rows.map((r) => {
            const out = {};
            for (const [alias, colRef] of Object.entries(projection)) {
              out[alias] = r[colRef._jsKey];
            }
            return out;
          });
        }
        return rows.map((r) => ({ ...r }));
      },
      async get() {
        const rows = await this.all();
        return rows[0] ?? null;
      },
    };
  },

  insert(t) {
    return {
      _values: [],
      _conflict: null,
      _returning: false,
      values(v) { this._values = Array.isArray(v) ? v : [v]; return this; },
      onConflictDoUpdate(cfg) { this._conflict = cfg; return this; },
      returning() { this._returning = true; return this; },
      async run() {
        const store = getStore(t);
        const affected = [];
        for (const item of this._values) {
          if (this._conflict) {
            const key = this._conflict.target._jsKey;
            const existing = store.rows.find((r) => r[key] === item[key]);
            if (existing) {
              for (const [k, v] of Object.entries(this._conflict.set)) {
                existing[k] = v?.__sql ? new Date() : v;
              }
              affected.push({ ...existing });
              continue;
            }
          }
          const created = applyDefaults(t, item, store);
          store.rows.push(created);
          affected.push({ ...created });
        }
        if (this._returning) return affected;
        return { rowsAffected: affected.length, lastInsertRowid: affected.at(-1)?.id ?? 0, rows: [] };
      },
    };
  },

  update(t) {
    return {
      _set: {},
      _where: null,
      _returning: false,
      set(s) { this._set = s; return this; },
      where(c) { this._where = c; return this; },
      returning() { this._returning = true; return this; },
      async run() {
        const store = getStore(t);
        const affected = [];
        for (const row of store.rows) {
          if (matches(row, this._where)) {
            for (const [k, v] of Object.entries(this._set)) {
              row[k] = v?.__sql ? new Date() : v;
            }
            affected.push({ ...row });
          }
        }
        if (this._returning) return affected;
        return { rowsAffected: affected.length, lastInsertRowid: 0, rows: [] };
      },
    };
  },

  delete(t) {
    return {
      _where: null,
      where(c) { this._where = c; return this; },
      async run() {
        const store = getStore(t);
        const before = store.rows.length;
        store.rows = store.rows.filter((r) => !matches(r, this._where));
        return { rowsAffected: before - store.rows.length, lastInsertRowid: 0, rows: [] };
      },
    };
  },

  async $count(t, cond) {
    const store = getStore(t);
    return store.rows.filter((r) => matches(r, cond)).length;
  },
};

export const kv = {
  async get(key) {
    return state.kv.has(key) ? state.kv.get(key) : null;
  },
  async set(key, value) {
    state.kv.set(key, value);
    return true;
  },
  async delete(key) {
    return state.kv.delete(key);
  },
};

export const tasks = {
  async enqueue(name, input = {}, options = {}) {
    state.enqueuedTasks.push({ name, input, options });
  },
};

export const api = new Proxy(
  {},
  {
    get(_, method) {
      return async (params) => {
        state.apiCalls.push({ method, params });
        if (method === 'getFileContent') {
          const id = typeof params === 'string' ? params : params.file_id;
          if (!state.fileContents.has(id)) {
            throw new BotApiError(400, 'Bad Request: invalid file_id', 'getFileContent');
          }
          return state.fileContents.get(id);
        }
        if (method === 'editMessageText' && state.editMessageError) {
          throw state.editMessageError;
        }
        return { ok: true };
      };
    },
  }
);

export async function fetch(url, init = {}) {
  state.fetchCalls.push({ url, init });
  if (state.fetchHandler) {
    return state.fetchHandler(url, init);
  }
  return {
    ok: true,
    status: 200,
    async text() {
      return JSON.stringify({
        model: 'openrouter/free',
        choices: [{ message: { content: 'مرحباً! هذا رد تجريبي.' } }],
      });
    },
    async json() {
      return {
        model: 'openrouter/free',
        choices: [{ message: { content: 'مرحباً! هذا رد تجريبي.' } }],
      };
    },
  };
}
