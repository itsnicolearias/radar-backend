import request from "supertest"
import app from "../app"
import * as setup from "./setup"

jest.mock("../config/email", () => ({ sendEmail: jest.fn().mockResolvedValue(undefined) }))

describe("Profile Endpoints", () => {
  beforeAll(setup.beforeAll)
  afterAll(setup.afterAll)
  afterEach(setup.afterEach)
  let authToken: string
  let userId: string

  beforeEach(async () => {
    const userData = {
      firstName: "Jane",
      lastName: "Smith",
      email: "jane.smith@example.com",
      password: "SecurePass123!",
    }

    const registerResponse = await request(app).post("/api/auth/register").send(userData)
    authToken = registerResponse.body.data.token
    userId = registerResponse.body.data.user.userId
  })

  describe("PATCH /api/profile", () => {
    it("should update a profile successfully", async () => {
      const profileData = {
        bio: "Software developer passionate about technology",
        age: 28,
        country: "USA",
        province: "California",
        interests: ["coding", "music", "travel"],
        showAge: true,
        showLocation: true,
        distanceRadius: 5000,
      }

      const response = await request(app)
        .patch("/api/profile")
        .set("Authorization", `Bearer ${authToken}`)
        .send({ Profile: profileData })
        .expect(200)

      expect(response.body.success).toBe(true)
      expect(response.body.data.Profile.bio).toBe(profileData.bio)
      expect(response.body.data.Profile.age).toBe(profileData.age)
      expect(response.body.data.Profile.interests).toEqual(profileData.interests)
    })

    it("should fail without authentication", async () => {
      const profileData = {
        bio: "Test bio",
        age: 25,
      }

      const response = await request(app).patch("/api/profile").send({ Profile: profileData }).expect(401)

      expect(response.body.success).toBe(false)
    })
  })

  describe("GET /api/profile", () => {
    beforeEach(async () => {
      const profileData = {
        bio: "Test bio",
        age: 30,
        country: "Canada",
      }

      await request(app)
        .patch("/api/profile")
        .set("Authorization", `Bearer ${authToken}`)
        .send({ Profile: profileData })
    })

    it("should get own profile", async () => {
      const response = await request(app).get("/api/profile").set("Authorization", `Bearer ${authToken}`).expect(200)

      expect(response.body.success).toBe(true)
      expect(response.body.data.userId).toBe(userId)
      expect(response.body.data.bio).toBe("Test bio")
    })

    it("should fail without authentication", async () => {
      const response = await request(app).get("/api/profile").expect(401)

      expect(response.body.success).toBe(false)
    })
  })
})
