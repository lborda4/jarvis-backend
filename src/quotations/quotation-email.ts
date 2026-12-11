const escape = (value: string) => value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]!));

export function quotationEmail(data: { clientName: string; quotationNumber: string; advisorName: string; total: number; message: string }) {
  const total = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(data.total);
  const intro = `Hola, ${data.clientName}. Adjuntamos tu cotización ${data.quotationNumber} con los servicios y beneficios seleccionados para tu negocio.`;
  const closing = data.advisorName ? `Tu asesor: ${data.advisorName}.` : 'Equipo comercial JARVIS.';
  return {
    subject: `JARVIS · Cotización ${data.quotationNumber}`,
    text: `${intro}\n\nTotal inicial: ${total} COP.\n${data.message}\n\nEncuentra el detalle, la vigencia, los medios de pago y las condiciones comerciales en el PDF adjunto.\n\n${closing}\nJARVIS COLOMBIA S.A.S. · https://www.jarviscol.com`,
    html: `<!doctype html><html lang="es"><head><meta charset="utf-8"></head><body style="margin:0;background:#edf3f6;font-family:Arial,Helvetica,sans-serif;color:#102c42;"><table role="presentation" width="100%"><tr><td align="center" style="padding:32px 16px;"><table role="presentation" width="100%" style="max-width:600px;background:#ffffff;border:1px solid #dce7ed;"><tr><td style="padding:24px;background:#102b46;"><img src="https://www.jarviscol.com/logo5.png" alt="JARVIS" width="70"><h1 style="color:#ffffff;font-size:24px;">Tu propuesta con JARVIS</h1></td></tr><tr><td style="padding:28px;"><p style="line-height:1.7;">${escape(intro)}</p><p style="padding:18px;background:#e6f6f4;"><strong>Total inicial: ${escape(total)} COP</strong></p>${data.message ? `<p style="white-space:pre-wrap;line-height:1.7;">${escape(data.message)}</p>` : ''}<p>Adjuntamos el PDF con el detalle de tu cotización, su vigencia, los medios de pago y las condiciones comerciales.</p><p>${escape(closing)}</p><p style="color:#526575;font-size:13px;">JARVIS COLOMBIA S.A.S.<br><a href="https://www.jarviscol.com">www.jarviscol.com</a></p></td></tr></table></td></tr></table></body></html>`,
  };
}
