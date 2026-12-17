import type { Model, ModelStatic } from "sequelize"
import { badRequest } from "@hapi/boom";
import { sequelize } from "../models"

export const beforeAll = async () => {
  try {
    await sequelize.authenticate()
    await sequelize.sync({ force: true })
  } catch (error) {
    throw badRequest(error);
  }
}

export const afterAll = async () => {
  try {
    await sequelize.close()
  } catch (error) {
    throw badRequest(error);
  }
}

export const afterEach = async () => {
  try {
    const models = sequelize.modelManager.getModelsTopoSortedByForeignKey()
    if (!models) throw new Error("Circular dependencies in test models")
    for (const model of models as ModelStatic<Model>[]) {
      await model.destroy({ where: {}, force: true })
    }
  } catch (error) {
    throw badRequest(error);
  }
}
