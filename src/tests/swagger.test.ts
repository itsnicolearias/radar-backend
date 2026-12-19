import type swaggerJsdoc from "swagger-jsdoc"
import { swaggerSpec } from "../config/swagger"

jest.mock("node:path", () => {
  const path = jest.requireActual<typeof import("node:path")>("node:path")
  return {
    ...path,
    resolve: (...segments: string[]) => path.resolve(...segments).replace(/\//g, "\\"),
  }
})

it("loads route operations and schema annotations when paths use Windows separators", () => {
  const spec = swaggerSpec as swaggerJsdoc.OAS3Definition
  expect(spec.paths).toMatchObject({
    "/api/auth/google": { post: { security: [], responses: { "201": expect.any(Object) } } },
    "/api/auth/google/link": { post: { security: [{ bearerAuth: [] }] } },
    "/api/auth/login": { post: expect.any(Object) },
    "/api/events": { get: expect.any(Object) },
    "/api/admin/events/drafts": { get: expect.any(Object) },
    "/api/signals/{id}": { get: expect.any(Object) },
  })
  expect(spec.components?.schemas).toMatchObject({
    User: { properties: { emailVerificationRequired: { type: "boolean", readOnly: true } } },
    RadarProximity: {
      required: ["distance"],
      properties: { distance: { type: "number", minimum: 50 } },
    },
    RadarUser: {
      allOf: [
        { $ref: "#/components/schemas/RadarProximity" },
        { properties: {
          lastLatitude: { nullable: true, enum: [null] },
          lastLongitude: { nullable: true, enum: [null] },
        } },
      ],
    },
    Event: expect.any(Object),
    ImportedEventEdit: expect.any(Object),
    Signal: expect.objectContaining({
      properties: expect.objectContaining({ signalId: expect.any(Object), senderId: expect.any(Object) }),
    }),
  })
})
