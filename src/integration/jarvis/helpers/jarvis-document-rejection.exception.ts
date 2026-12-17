import { BadGatewayException } from '@nestjs/common';

/** The provider definitively refused issuance; the same reserved draft can be corrected. */
export class JarvisDocumentRejectionException extends BadGatewayException {
  override getResponse(): object {
    const response = super.getResponse();
    return { ...(typeof response === 'string' ? { message: response } : response), code: 'JARVIS_DOCUMENT_REJECTED' };
  }
}
