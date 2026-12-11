import { HttpService } from '@nestjs/axios';
import axios, { type AxiosAdapter } from 'axios';
import { NextPymeApiClient } from './nextpyme-api.client';

it('conserva los archivos en base64 dentro de annexes al serializar el JSON HTTP', async () => {
  const pdf = Buffer.from('%PDF-1.4\ncontenido del archivo adicional\n%%EOF');
  const png = Buffer.from('89504e470d0a1a0a0000000049454e44ae426082', 'hex');
  const annexes = [
    { document: pdf.toString('base64'), extension: 'pdf' },
    { document: png.toString('base64'), extension: 'png' },
  ];
  let captured: { document: string; extension: string }[] | undefined;
  const adapter: AxiosAdapter = async config => {
    expect(config.url).toBe('https://nextpyme.example/api/ubl2.1/send-email');
    expect(config.headers.get('Content-Type')).toBe('application/json');
    expect(config.headers.get('Authorization')).toBe('Bearer test-company-token');
    const body = JSON.parse(config.data);
    expect(body.annexes).toEqual(annexes);
    expect(body.base64graphicrepresentation).toBe('cGRmLWRlLWxhLWZhY3R1cmE=');
    captured = body.annexes;
    return { status: 200, statusText: 'OK', headers: {}, config, data: { success: true } };
  };
  const http = new HttpService(axios.create({ adapter }));
  const config = { get: () => 'https://nextpyme.example/api/ubl2.1' };
  const client = new NextPymeApiClient(http, config as never);
  await client.sendDocumentEmail({
    prefix: 'FE', number: '1', alternate_email: 'cliente@example.com', annexes,
    base64graphicrepresentation: 'cGRmLWRlLWxhLWZhY3R1cmE=',
  }, 'test-company-token');
  expect(captured).toBeDefined();
  expect(Buffer.from(captured![0].document, 'base64')).toEqual(pdf);
  expect(Buffer.from(captured![1].document, 'base64')).toEqual(png);
});
