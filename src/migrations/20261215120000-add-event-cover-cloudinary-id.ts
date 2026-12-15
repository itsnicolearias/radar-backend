import { DataTypes, type QueryInterface, QueryTypes } from "sequelize";

export default {
  async up(queryInterface: QueryInterface) {
    const [{ schema }] = await queryInterface.sequelize.query<{ schema: string }>(
      "SELECT current_schema() AS schema", { type: QueryTypes.SELECT },
    );
    await queryInterface.addColumn({ tableName: "events", schema }, "cover_cloudinary_public_id", {
      type: DataTypes.TEXT,
      allowNull: true,
    });
  },

  async down(queryInterface: QueryInterface) {
    const [{ schema }] = await queryInterface.sequelize.query<{ schema: string }>(
      "SELECT current_schema() AS schema", { type: QueryTypes.SELECT },
    );
    await queryInterface.removeColumn({ tableName: "events", schema }, "cover_cloudinary_public_id");
  },
};
