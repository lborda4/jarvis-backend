type RecordValue = Record<string, unknown>;
interface LogFields {
  [name: string]: true | LogFields;
}

const validation: LogFields = {
  ErrorMessage: { string: true },
  IsValid: true,
  StatusCode: true,
  StatusDescription: true,
  StatusMessage: true,
};
const fields: LogFields = {
  success: true,
  message: true,
  send_email_success: true,
  send_email_date_time: true,
  ResponseDian: {
    ...validation,
    Envelope: {
      Header: {
        Action: { _attributes: { mustUnderstand: true }, _value: true },
        Security: {
          _attributes: { mustUnderstand: true },
          Timestamp: {
            _attributes: { Id: true },
            Created: true,
            Expires: true,
          },
        },
      },
      Body: { SendBillSyncResponse: { SendBillSyncResult: validation } },
    },
  },
};

function scalar(value: unknown, token?: string): unknown {
  if (typeof value === 'string')
    return token ? value.split(token).join('[REDACTED]') : value;
  if (value === null || typeof value === 'boolean' || typeof value === 'number')
    return value;
  return undefined;
}

function select(
  value: unknown,
  allowed: LogFields,
  token?: string,
): RecordValue {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const source = value as RecordValue;
  const result: RecordValue = {};
  for (const [name, rule] of Object.entries(allowed)) {
    const key = Object.keys(source).find(
      (candidate) => candidate.toLowerCase() === name.toLowerCase(),
    );
    if (key === undefined) continue;
    const item = source[key];
    if (rule === true) {
      const safe = Array.isArray(item)
        ? item
            .map((entry) => scalar(entry, token))
            .filter((entry) => entry !== undefined)
        : scalar(item, token);
      if (safe !== undefined) result[name] = safe;
    } else {
      const selected = select(item, rule, token);
      if (Object.keys(selected).length) result[name] = selected;
    }
  }
  return result;
}

/** Log only the selected issuance and DIAN fields; never serialize the complete response. */
export function invoiceResponseForLog(
  value: unknown,
  token?: string,
): RecordValue {
  return select(value, fields, token?.trim() || undefined);
}
