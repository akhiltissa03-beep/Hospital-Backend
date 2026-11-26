import { BadRequestException, Injectable, PipeTransform } from "@nestjs/common";
import { registerDecorator, type ValidationOptions } from "class-validator";
import { generateCryptId, isCryptId, type CryptPrefix } from "../utils/crypt-id.js";

/** Injectable wrapper, so controllers and services use one generator and tests can replace it. */
@Injectable()
export class CryptIdService {
  generate(prefix: CryptPrefix): string {
    return generateCryptId(prefix);
  }
  isValid(value: unknown, prefix?: CryptPrefix): value is string {
    return isCryptId(value, prefix);
  }
}

/** For route parameters: `@Param("id", new CryptIdPipe("h")) id: string`. Rejects anything that is not a crypt_id with 400. */
export class CryptIdPipe implements PipeTransform<unknown, string> {
  constructor(private readonly prefix?: CryptPrefix) {}
  transform(value: unknown): string {
    if (!isCryptId(value, this.prefix)) throw new BadRequestException("Invalid id");
    return value;
  }
}

/** For DTO fields: `@IsCryptId("h") id!: string`. */
export function IsCryptId(prefix?: CryptPrefix, options?: ValidationOptions) {
  return (target: object, propertyName: string) =>
    registerDecorator({
      name: "isCryptId",
      target: target.constructor,
      propertyName,
      options: { message: "Invalid id", ...options },
      validator: { validate: (v: unknown) => isCryptId(v, prefix) },
    });
}
