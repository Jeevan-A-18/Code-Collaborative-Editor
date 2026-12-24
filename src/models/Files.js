import mongoose from 'mongoose';

const fileSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    language: {
      type: String,
      default: 'javascript',
    },
    content: {
      type: String,
      default: '',
    },
    yjsState: {
      type: Buffer,
      default: null,
    },
    workspace: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
    },
  },
  { timestamps: true }
);


fileSchema.index({ workspace: 1, name: 1 }, { unique: true });

const File = mongoose.model('File', fileSchema);
export default File;