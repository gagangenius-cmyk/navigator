import { Sequelize } from 'sequelize';
import dotenv from 'dotenv';
import mysql from 'mysql2';

// Load environment variables
dotenv.config();

// Create Sequelize instance
const sequelize = new Sequelize(
  process.env.DATABASE_URL || 'mysql://root:@localhost:3306/dmconsultant_mydmcons_dm',
  {
    dialect: 'mysql',
    dialectModule: mysql,
    // Printing every query drowns the terminal; set SQL_LOG=true when you need to see them.
    logging: process.env.SQL_LOG === 'true' ? console.log : false,
    pool: {
      max: 5,
      min: 0,
      acquire: 30000,
      // Many serverless instances share the database's 151 connections, so let unused ones go quickly.
      idle: 10000
    },
    define: {
      timestamps: false,
      freezeTableName: true,
    },
    dialectOptions: {
      dateStrings: true,
      typeCast: true,
    },
  }
);

// Test the connection
const connectDB = async () => {
  try {
    await sequelize.authenticate();
    console.log('✅ Database connected successfully with Sequelize');
    // The CrmMessageTemplates model selects the scope columns on every query, so
    // they must exist before any broadcast route touches the table. Memoized and
    // non-fatal (e.g. the table may not exist yet on a fresh DB).
    try {
      await (await import('./ensureTemplateScopeColumns')).ensureTemplateScopeColumns();
    } catch (scopeError) {
      console.warn('Template scope columns not ensured:', (scopeError as Error).message);
    }
  } catch (error) {
    // Fail only this request. Exiting the process would also kill every other request this instance is serving
    // (including logins) because of one connection timeout; the next request simply tries again.
    console.error('❌ Unable to connect to the database:', error);
    throw error;
  }
};

export { sequelize, connectDB };