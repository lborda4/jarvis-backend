import { BadGatewayException } from '@nestjs/common';

/** The provider definitively refused issuance; the same reserved draft can be corrected. */
export class JarvisDocumentRejectionException extends BadGatewayException {}
